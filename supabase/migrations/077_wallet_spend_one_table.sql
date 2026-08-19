-- supabase/migrations/077_wallet_spend_one_table.sql
-- Folds the credits side onto connected_wallets and drops connected_wallets_spend.
-- One row per wallet, one place to look.
--
-- Note on what was actually redundant: the view stored nothing — it was a saved
-- query over connected_wallets plus the two ledgers. What was awkward is that a
-- wallet's money lived half in a table and half in a view. After this migration
-- every per-wallet figure is a column on connected_wallets, and the ledgers
-- (credited_transfers, recipe_mints) stay as the receipts those columns are
-- accumulated from and can be rebuilt from.
--
-- Column names now match what the view exposed, so anything already reading
-- total_check_spend_eth / checks_acquired keeps the same vocabulary.

-- ── Rename the two long-dead columns to say what they hold ─────────────────
-- total_spent_eth and checks_purchased have been zero since the table was made
-- by hand. 075 gave them a writer; this gives them names that survive being
-- read next to the credits columns added below.

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns
             WHERE table_name = 'connected_wallets' AND column_name = 'total_spent_eth') THEN
    ALTER TABLE connected_wallets RENAME COLUMN total_spent_eth TO total_check_spend_eth;
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.columns
             WHERE table_name = 'connected_wallets' AND column_name = 'checks_purchased') THEN
    ALTER TABLE connected_wallets RENAME COLUMN checks_purchased TO checks_acquired;
  END IF;
END $$;

-- ── The credits side, now stored rather than summed at read time ───────────

ALTER TABLE connected_wallets
  ADD COLUMN IF NOT EXISTS total_eth_paid    numeric     NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS total_usd_paid    numeric     NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS credits_bought    numeric     NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS purchase_count    integer     NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS last_purchase_at  timestamptz,
  ADD COLUMN IF NOT EXISTS mint_count        integer     NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS last_mint_at      timestamptz;

-- ── One function to rebuild every total from the ledgers ────────────────────
-- Replaces recompute_wallet_check_spend, which only covered the mint side.
-- This is the repair path and also the backfill below: the accumulators are a
-- convenience, the ledgers are the truth.

DROP FUNCTION IF EXISTS recompute_wallet_check_spend();

CREATE OR REPLACE FUNCTION recompute_wallet_spend()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  -- Credits paid in. NULL wei (pre-074 rows, or Sepolia transfers that were
  -- never resolved) contributes nothing rather than reading as a zero purchase.
  UPDATE connected_wallets cw
  SET total_eth_paid   = COALESCE(p.eth, 0),
      total_usd_paid   = COALESCE(p.usd, 0),
      credits_bought   = COALESCE(p.credits, 0),
      purchase_count   = COALESCE(p.n, 0),
      last_purchase_at = p.last_at
  FROM (
    SELECT wallet_address,
           SUM(wei_amount) / 1e18 AS eth,
           SUM(usd_value)         AS usd,
           SUM(credits)           AS credits,
           COUNT(*)               AS n,
           MAX(created_at)        AS last_at
    FROM credited_transfers
    WHERE wallet_address IS NOT NULL AND wei_amount IS NOT NULL
    GROUP BY wallet_address
  ) p
  WHERE p.wallet_address = cw.address;

  -- Checks bought to compose.
  UPDATE connected_wallets cw
  SET total_check_spend_eth = COALESCE(m.eth, 0),
      checks_acquired       = COALESCE(m.checks, 0),
      mint_count            = COALESCE(m.n, 0),
      last_mint_at          = m.last_at
  FROM (
    SELECT wallet_address,
           SUM(token_cost_wei + fee_wei) / 1e18       AS eth,
           SUM(checks_count)                          AS checks,
           COUNT(*)                                   AS n,
           MAX(COALESCE(block_time, created_at))      AS last_at
    FROM recipe_mints
    GROUP BY wallet_address
  ) m
  WHERE m.wallet_address = cw.address;
END;
$$;

REVOKE EXECUTE ON FUNCTION recompute_wallet_spend() FROM PUBLIC, anon, authenticated;

-- ── Credits writer now accumulates too ─────────────────────────────────────
-- Same guard as the mint side: the counters move only when the ledger insert
-- actually created a row, so a redelivered webhook credits nothing twice.
-- A payment can arrive from a wallet that never hit log_wallet_connect, so the
-- upsert creates the row rather than assuming it exists.

CREATE OR REPLACE FUNCTION credit_wallet_from_transfer(
  p_wallet_address text,
  p_credits        numeric,
  p_tx_hash        text,
  p_wei_amount     numeric DEFAULT NULL,
  p_usd_value      numeric DEFAULT NULL
)
RETURNS numeric
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_new_balance numeric;
  v_inserted    int;
  v_wallet      text := lower(p_wallet_address);
BEGIN
  INSERT INTO credited_transfers (tx_hash, wallet_address, wei_amount, usd_value, credits)
  VALUES (p_tx_hash, v_wallet, p_wei_amount, p_usd_value, p_credits)
  ON CONFLICT (tx_hash) DO NOTHING;
  GET DIAGNOSTICS v_inserted = ROW_COUNT;

  IF v_inserted = 0 THEN
    -- Already credited. Balance unchanged and the stored payment left alone: a
    -- retry must not rewrite what was already banked.
    RETURN COALESCE((SELECT balance_credits FROM wallet_credits WHERE wallet_address = v_wallet), 0);
  END IF;

  INSERT INTO wallet_credits (wallet_address, balance_credits, updated_at)
  VALUES (v_wallet, p_credits, now())
  ON CONFLICT (wallet_address)
  DO UPDATE SET balance_credits = wallet_credits.balance_credits + EXCLUDED.balance_credits,
                updated_at      = now()
  RETURNING balance_credits INTO v_new_balance;

  INSERT INTO connected_wallets (
    address, total_eth_paid, total_usd_paid, credits_bought, purchase_count, last_purchase_at
  )
  VALUES (
    v_wallet, COALESCE(p_wei_amount, 0) / 1e18, COALESCE(p_usd_value, 0), p_credits, 1, now()
  )
  ON CONFLICT (address) DO UPDATE
    SET total_eth_paid   = connected_wallets.total_eth_paid + EXCLUDED.total_eth_paid,
        total_usd_paid   = connected_wallets.total_usd_paid + EXCLUDED.total_usd_paid,
        credits_bought   = connected_wallets.credits_bought + EXCLUDED.credits_bought,
        purchase_count   = connected_wallets.purchase_count + 1,
        last_purchase_at = now(),
        last_seen        = now();

  RETURN v_new_balance;
END;
$$;

REVOKE EXECUTE ON FUNCTION credit_wallet_from_transfer(text, numeric, text, numeric, numeric)
  FROM PUBLIC, anon, authenticated;

-- ── Mint writer: renamed columns, plus the mint counters ───────────────────

CREATE OR REPLACE FUNCTION log_recipe_mint(
  p_tx_hash        text,
  p_log_index      integer,
  p_block_number   bigint,
  p_wallet_address text,
  p_abcd_token_id  numeric,
  p_token_ids      numeric[],
  p_token_cost_wei numeric,
  p_fee_wei        numeric,
  p_checks_count   integer DEFAULT 4,
  p_block_time     timestamptz DEFAULT NULL
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_inserted int;
  v_wallet   text := lower(p_wallet_address);
BEGIN
  INSERT INTO recipe_mints (
    tx_hash, log_index, block_number, wallet_address,
    abcd_token_id, token_ids, token_cost_wei, fee_wei, checks_count, block_time
  )
  VALUES (
    p_tx_hash, p_log_index, p_block_number, v_wallet,
    p_abcd_token_id, p_token_ids, p_token_cost_wei, p_fee_wei, p_checks_count, p_block_time
  )
  ON CONFLICT (tx_hash, log_index) DO NOTHING;

  GET DIAGNOSTICS v_inserted = ROW_COUNT;
  IF v_inserted = 0 THEN
    RETURN false;
  END IF;

  INSERT INTO connected_wallets (
    address, total_check_spend_eth, checks_acquired, mint_count, last_mint_at
  )
  VALUES (
    v_wallet, (p_token_cost_wei + p_fee_wei) / 1e18, p_checks_count, 1,
    COALESCE(p_block_time, now())
  )
  ON CONFLICT (address) DO UPDATE
    SET total_check_spend_eth = connected_wallets.total_check_spend_eth + EXCLUDED.total_check_spend_eth,
        checks_acquired       = connected_wallets.checks_acquired + EXCLUDED.checks_acquired,
        mint_count            = connected_wallets.mint_count + 1,
        last_mint_at          = EXCLUDED.last_mint_at,
        last_seen             = now();

  RETURN true;
END;
$$;

REVOKE EXECUTE ON FUNCTION log_recipe_mint(text, integer, bigint, text, numeric, numeric[], numeric, numeric, integer, timestamptz)
  FROM PUBLIC, anon, authenticated;

-- ── Backfill the new columns from the ledgers ──────────────────────────────

SELECT recompute_wallet_spend();

-- ── Retire the dead purchase logger ────────────────────────────────────────
-- log_wallet_purchase was captured in 051 as already-dead (no callers in app or
-- edge-function code) and writes to the two columns renamed above, so it is now
-- both dead AND broken. Its definition survives in migration 051 if it is ever
-- wanted back.

DROP FUNCTION IF EXISTS log_wallet_purchase(text, numeric, integer);

-- ── The view has no job left ───────────────────────────────────────────────

DROP VIEW IF EXISTS connected_wallets_spend;

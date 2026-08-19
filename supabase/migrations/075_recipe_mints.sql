-- supabase/migrations/075_recipe_mints.sql
-- Records every recipe mint: what the wallet paid, and which Checks it bought
-- and composed. Running totals accumulate onto connected_wallets.
--
-- connected_wallets.total_spent_eth and .checks_purchased have existed since the
-- table was hand-made, and have read zero ever since because their only writer
-- (log_wallet_purchase) is called from nowhere. This migration finally gives
-- them a real writer rather than adding a third place for the same number.
--
-- The usual objection to running totals is drift. It is contained here: the
-- counters are bumped inside log_recipe_mint, in the same statement-run as the
-- ledger insert, and only when that insert actually created a row. A redelivered
-- webhook or a re-org replay hits ON CONFLICT DO NOTHING and bumps nothing. And
-- because recipe_mints keeps every event, the totals can always be recomputed
-- from it if they are ever doubted — see the recompute block at the bottom.

-- ── One row per RecipeMinted event ─────────────────────────────────────────
-- Keyed by (tx_hash, log_index) rather than tx_hash alone: nothing stops a
-- future batching contract from emitting two mints in one transaction, and a
-- primary key that assumes otherwise would silently drop the second.
--
-- token_cost_wei is the event's `tokenCost`, which the contract computes as
-- msg.value - serviceFee - refund. That is what actually reached the sellers,
-- not what the wallet offered — Seaport can refund excess mid-fill, so the
-- amount sent overstates the spend.
--
-- token_ids holds all four Checks in the order the contract names them:
-- [k1, b1, k2, b2]. k1 is also abcd_token_id, because compositing keeps the
-- keeper's id — it is stored twice on purpose, once as the identity of the
-- resulting piece and once as part of what was bought.

CREATE TABLE IF NOT EXISTS recipe_mints (
  tx_hash        text        NOT NULL,
  log_index      integer     NOT NULL,
  block_number   bigint      NOT NULL,
  wallet_address text        NOT NULL,
  abcd_token_id  numeric     NOT NULL,
  token_ids      numeric[]   NOT NULL,
  token_cost_wei numeric     NOT NULL,
  fee_wei        numeric     NOT NULL,
  checks_count   integer     NOT NULL DEFAULT 4,
  -- When the mint happened on chain. Distinct from created_at, which is when we
  -- learned about it. The live webhook leaves it NULL, where the two are the
  -- same moment to within a block.
  block_time     timestamptz,
  created_at     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tx_hash, log_index)
);

CREATE INDEX IF NOT EXISTS recipe_mints_wallet_idx ON recipe_mints (wallet_address);

ALTER TABLE recipe_mints ENABLE ROW LEVEL SECURITY;

-- ── Writer: ledger row + running totals, atomically ────────────────────────
-- Returns true only when a row was actually inserted, so the caller can tell a
-- fresh mint from a repeat.
--
-- total_spent_eth accumulates token cost PLUS service fee: that is what left the
-- wallet for this mint (net of the refund the contract already subtracted, and
-- excluding gas, which never reaches us). The two components stay separate in
-- recipe_mints, so a stricter definition can be recomputed without re-reading
-- the chain.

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
  v_spent_eth numeric;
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

  -- Wei is the honest unit on chain, but this column has been named and typed
  -- in ETH since it was created, and other things may already read it that way.
  -- Converting here keeps that contract; recipe_mints retains full wei precision.
  v_spent_eth := (p_token_cost_wei + p_fee_wei) / 1e18;

  INSERT INTO connected_wallets (address, total_spent_eth, checks_purchased)
  VALUES (v_wallet, v_spent_eth, p_checks_count)
  ON CONFLICT (address) DO UPDATE
    SET total_spent_eth  = connected_wallets.total_spent_eth + EXCLUDED.total_spent_eth,
        checks_purchased = connected_wallets.checks_purchased + EXCLUDED.checks_purchased,
        last_seen        = now();

  RETURN true;
END;
$$;

REVOKE EXECUTE ON FUNCTION log_recipe_mint(text, integer, bigint, text, numeric, numeric[], numeric, numeric, integer, timestamptz)
  FROM PUBLIC, anon, authenticated;

-- ── Repair ─────────────────────────────────────────────────────────────────
-- Recomputes both running totals from the ledger. Not called by anything; it
-- exists so that "the counters look wrong" is a one-line fix rather than an
-- investigation. Safe to run at any time — recipe_mints is the source of truth.

CREATE OR REPLACE FUNCTION recompute_wallet_check_spend()
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  UPDATE connected_wallets cw
  SET total_spent_eth  = COALESCE(m.spent_eth, 0),
      checks_purchased = COALESCE(m.checks, 0)
  FROM (
    SELECT wallet_address,
           SUM(token_cost_wei + fee_wei) / 1e18 AS spent_eth,
           SUM(checks_count)                    AS checks
    FROM recipe_mints
    GROUP BY wallet_address
  ) m
  WHERE m.wallet_address = cw.address;
$$;

REVOKE EXECUTE ON FUNCTION recompute_wallet_check_spend() FROM PUBLIC, anon, authenticated;

-- ── Read surface ───────────────────────────────────────────────────────────
-- Replaces the 074 view, adding the purchase side. Credits paid and checks
-- bought are separate money going to separate places, so they stay separate
-- columns rather than being added into one "spend" figure that would mean
-- nothing on its own.
--
-- The check-spend columns read from connected_wallets, which is where they now
-- accumulate, so this view and the table can never disagree.

CREATE OR REPLACE VIEW connected_wallets_spend AS
SELECT
  cw.address,
  cw.ens_name,
  cw.first_seen,
  cw.last_seen,
  cw.visit_count,

  -- Paid in for credits (migration 074)
  COALESCE(paid.total_wei, 0)      AS total_eth_paid_wei,
  COALESCE(paid.total_usd, 0)      AS total_usd_paid,
  COALESCE(paid.total_credits, 0)  AS total_credits_bought,
  COALESCE(paid.transfer_count, 0) AS purchase_count,
  paid.last_purchase_at,

  -- Spent buying Checks to compose
  cw.total_spent_eth               AS total_check_spend_eth,
  cw.checks_purchased              AS checks_acquired,
  COALESCE(mints.mint_count, 0)    AS mint_count,
  mints.last_mint_at
FROM connected_wallets cw
LEFT JOIN (
  SELECT
    wallet_address,
    SUM(wei_amount)  AS total_wei,
    SUM(usd_value)   AS total_usd,
    SUM(credits)     AS total_credits,
    COUNT(*)         AS transfer_count,
    MAX(created_at)  AS last_purchase_at
  FROM credited_transfers
  WHERE wallet_address IS NOT NULL
  GROUP BY wallet_address
) paid ON paid.wallet_address = cw.address
LEFT JOIN (
  SELECT
    wallet_address,
    COUNT(*)                              AS mint_count,
    MAX(COALESCE(block_time, created_at)) AS last_mint_at
  FROM recipe_mints
  GROUP BY wallet_address
) mints ON mints.wallet_address = cw.address;

REVOKE ALL ON connected_wallets_spend FROM PUBLIC, anon, authenticated;

-- supabase/migrations/074_wallet_eth_paid.sql
-- Records how much ETH each wallet actually paid for credits, and exposes the
-- per-wallet total as a view.
--
-- Why this is not a column on connected_wallets: that table already carries
-- total_spent_eth from migration 051, and it has been zero forever because its
-- only writer (log_wallet_purchase) has no callers. A second stored total would
-- drift the same way. The numbers below are summed from the transfer rows at
-- read time, so they cannot disagree with what was credited.
--
-- What could not be recovered: credited_transfers stored only tx_hash, so every
-- transfer before this migration has no wallet and no amount on it. Those rows
-- are left NULL rather than guessed at, and the view skips them. Backfilling
-- them means reading each tx off-chain — see backend/scripts/backfill-credit-transfers.ts.

-- ── Capture what was previously thrown away ────────────────────────────────

ALTER TABLE credited_transfers
  ADD COLUMN IF NOT EXISTS wallet_address text,
  ADD COLUMN IF NOT EXISTS wei_amount     numeric,
  ADD COLUMN IF NOT EXISTS usd_value      numeric,
  ADD COLUMN IF NOT EXISTS credits        numeric;

CREATE INDEX IF NOT EXISTS credited_transfers_wallet_idx
  ON credited_transfers (wallet_address);

-- ── The writer now keeps the payment, not just the fact of it ──────────────
-- Signature changes (two new trailing args), so the old three-arg version is
-- dropped explicitly. p_wei_amount is the ETH that arrived; p_credits is what
-- was granted for it. They are different units and both are worth keeping:
-- the package matching in credits-webhook happens against a live oracle price,
-- so the same package can cost different amounts of ETH on different days.

DROP FUNCTION IF EXISTS credit_wallet_from_transfer(text, numeric, text);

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
BEGIN
  INSERT INTO credited_transfers (tx_hash, wallet_address, wei_amount, usd_value, credits)
  VALUES (p_tx_hash, lower(p_wallet_address), p_wei_amount, p_usd_value, p_credits)
  ON CONFLICT (tx_hash) DO NOTHING;
  GET DIAGNOSTICS v_inserted = ROW_COUNT;

  IF v_inserted = 0 THEN
    -- Already credited for this transfer. The balance is returned unchanged and
    -- the stored payment is left alone: a retried delivery must not be able to
    -- rewrite the amount recorded for a transfer that was already banked.
    RETURN COALESCE((SELECT balance_credits FROM wallet_credits WHERE wallet_address = lower(p_wallet_address)), 0);
  END IF;

  INSERT INTO wallet_credits (wallet_address, balance_credits, updated_at)
  VALUES (lower(p_wallet_address), p_credits, now())
  ON CONFLICT (wallet_address)
  DO UPDATE SET balance_credits = wallet_credits.balance_credits + EXCLUDED.balance_credits, updated_at = now()
  RETURNING balance_credits INTO v_new_balance;

  RETURN v_new_balance;
END;
$$;

REVOKE EXECUTE ON FUNCTION credit_wallet_from_transfer(text, numeric, text, numeric, numeric)
  FROM PUBLIC, anon, authenticated;

-- ── The read surface ───────────────────────────────────────────────────────
-- One row per wallet that has ever connected, with what it paid alongside the
-- rest of its profile. Wallets that never bought credits read 0, not NULL, so
-- the column sorts and sums without special-casing.

CREATE OR REPLACE VIEW connected_wallets_spend AS
SELECT
  cw.address,
  cw.ens_name,
  cw.first_seen,
  cw.last_seen,
  cw.visit_count,
  COALESCE(paid.total_wei, 0)      AS total_eth_paid_wei,
  COALESCE(paid.total_usd, 0)      AS total_usd_paid,
  COALESCE(paid.total_credits, 0)  AS total_credits_bought,
  COALESCE(paid.transfer_count, 0) AS purchase_count,
  paid.last_purchase_at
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
) paid ON paid.wallet_address = cw.address;

-- Analytics surface, same posture as the tables it reads: no direct Data API
-- access, service role only.
REVOKE ALL ON connected_wallets_spend FROM PUBLIC, anon, authenticated;

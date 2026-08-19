-- supabase/migrations/076_spend_view_in_eth.sql
-- Restates connected_wallets_spend in ETH. Wei is the honest on-chain unit but
-- an unreadable one in a table view: 5253563229260245 and 5000000000000000 are
-- hard to tell apart at a glance, and every number on this view exists to be
-- eyeballed.
--
-- The ledgers keep wei. credited_transfers.wei_amount and
-- recipe_mints.token_cost_wei stay exact integers, because they are the record
-- everything else is derived from and integers cannot round. The conversion
-- happens here, at the point of reading, and is exact: Postgres numeric is
-- arbitrary-precision, so wei/1e18 loses nothing.
--
-- DROP then CREATE rather than CREATE OR REPLACE: replacing a view cannot rename
-- or retype an existing column, and this does both.

DROP VIEW IF EXISTS connected_wallets_spend;

CREATE VIEW connected_wallets_spend AS
SELECT
  cw.address,
  cw.ens_name,
  cw.first_seen,
  cw.last_seen,
  cw.visit_count,

  -- Paid in for credits. NULL wei (a transfer from before migration 074, or a
  -- Sepolia test transfer that was never resolved) contributes nothing rather
  -- than reading as a zero-ETH purchase.
  COALESCE(paid.total_wei, 0) / 1e18 AS total_eth_paid,
  COALESCE(paid.total_usd, 0)        AS total_usd_paid,
  COALESCE(paid.total_credits, 0)    AS total_credits_bought,
  COALESCE(paid.transfer_count, 0)   AS purchase_count,
  paid.last_purchase_at,

  -- Spent buying Checks to compose. Already accumulated in ETH on
  -- connected_wallets by log_recipe_mint, so it needs no conversion.
  cw.total_spent_eth              AS total_check_spend_eth,
  cw.checks_purchased             AS checks_acquired,
  COALESCE(mints.mint_count, 0)   AS mint_count,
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

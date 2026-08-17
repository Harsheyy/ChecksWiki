-- supabase/migrations/071_checkmath_no_editions_variant.sql
-- A second optimal-combination variant: the executable one.
--
-- optimal_combination_cost answers "what is the cheapest bag of pieces that
-- merges into one single," pooling Checks Editions into the weight-1 tier as
-- an economic equivalent of a checks_count=80 token. That is a fair price
-- signal but not a plan anyone can execute: an Edition has to be minted into
-- a Checks Original first, a contract call the combination never models.
--
-- These two columns carry the same DP run over a pool with Editions removed —
-- every item is a real Checks VV token, so the bag can be bought and merged
-- exactly as listed. The accelerator consumes this variant; the checkmath
-- card offers both behind a toggle and defaults to this one.
--
-- Both stay NULL for every row written before this deploy. The variant did
-- not exist then and cannot be backfilled — the historical listing data it
-- would need was never retained. Readers must render "no data", not zero.
-- In practice only the newest row is ever read, so this is visible for at
-- most one hour: the window between this deploy and the next :30 sync.
--
-- checkmath_daily and rollup_checkmath_day are deliberately untouched. The
-- history chart plots the with-Editions series only (the with-Editions pool
-- is a superset, so its DP minimum is always <= this one's — a "cheapest of
-- the two" rule would resolve to with-Editions every single day), and that
-- series keeps its full continuous history.

-- IF NOT EXISTS throughout: the remote schema_migrations table is stale, so
-- migrations get applied by hand and may be re-run.
ALTER TABLE checkmath_snapshots
  ADD COLUMN IF NOT EXISTS optimal_combination_no_editions_cost double precision,
  ADD COLUMN IF NOT EXISTS optimal_combination_no_editions      jsonb,
  -- Token Works (TokenStrategy-held) tokens now compete for both headline
  -- numbers, and they have no OpenSea listing. Combination items carry a
  -- `tokenWorks` flag inside the jsonb; the cheapest single is a bare token id,
  -- so its provenance needs a column of its own or the card links the headline
  -- price to a dead OpenSea page. NULL when there is no cheapest single at all.
  ADD COLUMN IF NOT EXISTS cheapest_single_is_tokenworks boolean;

COMMENT ON COLUMN checkmath_snapshots.optimal_combination_no_editions_cost IS
  'Optimal combination cost over Checks VV only (Token Works included, Editions excluded) — the executable variant. NULL before 2026-08-17 and whenever inventory cannot reach 64 weight-units.';
COMMENT ON COLUMN checkmath_snapshots.optimal_combination_no_editions IS
  '{items: [{tokenId, checksCount, ethPrice, collection}, ...]} for the Editions-free variant. Trimmed by the nightly retention sweep on the same schedule as optimal_combination.';

-- ── Retention ────────────────────────────────────────────────────────────────
-- Migration 053's nightly sweep nulls the jsonb baskets past 7 days, since
-- they are ~95% of the table's bytes and only the current snapshot's basket
-- is ever read. Adding a second basket column without extending the sweep
-- would silently halve retention's effect, so both are trimmed together.
CREATE OR REPLACE FUNCTION checkmath_nightly_maintenance()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  PERFORM rollup_checkmath_day(((now() AT TIME ZONE 'UTC')::date - 1));

  UPDATE checkmath_snapshots
  SET optimal_combination             = NULL,
      optimal_combination_no_editions = NULL
  WHERE computed_at < now() - interval '7 days'
    AND (optimal_combination IS NOT NULL OR optimal_combination_no_editions IS NOT NULL);
END $$;

REVOKE ALL ON FUNCTION checkmath_nightly_maintenance() FROM public;
GRANT EXECUTE ON FUNCTION checkmath_nightly_maintenance() TO service_role;

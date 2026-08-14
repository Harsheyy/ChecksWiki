-- supabase/migrations/066_drop_all_permutations.sql
-- Completes Stage 4 of docs/plans/upcoming/2026-08-14-permutations-merge-design.md
--
-- 064 merged all_permutations into `permutations` but deliberately left the old
-- table in place as rollback. It earned that keep the same day: applying 064
-- before the frontend deploy leaked market composites into the Token Works feed,
-- and recovery was a single DELETE precisely because this table still held the
-- market rows. See the deploy-order warning at the top of 064.
--
-- Dropping it now that the merged path is proven end to end: both populate
-- scripts run green in GitHub Actions against the merged schema, both feeds
-- serve correctly through their views, and the live bundle contains no
-- reference to all_permutations.
--
-- Recovery without this table, should it ever be needed: the market rows are
-- fully regenerable in about four minutes with
--   npm run populate-market
-- which rebuilds them from currently-listed checks. Nothing here is unique data
-- — it is a derived sample, not a source of truth.
--
-- Verified before writing this migration: no views, no foreign keys, and no
-- application or edge-function code reference all_permutations. The only
-- remaining dependants were the three functions dropped below, all of which
-- became dead when 064 introduced swap_permutation_source().

DROP FUNCTION IF EXISTS swap_all_permutations();
DROP FUNCTION IF EXISTS truncate_all_permutations_staging();
DROP FUNCTION IF EXISTS truncate_all_permutations();

DROP TABLE IF EXISTS all_permutations_staging;
DROP TABLE IF EXISTS all_permutations;

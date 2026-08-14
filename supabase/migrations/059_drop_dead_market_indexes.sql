-- supabase/migrations/059_drop_dead_market_indexes.sql
-- Stage 2 of docs/plans/upcoming/2026-08-14-permutations-merge-design.md
--
-- Drops eight indexes on all_permutations that no query uses. NO TABLE OR ROW
-- IS DROPPED — every one of the 250,000 rows stays exactly where it is. These
-- are lookup structures beside the data, and each is rebuildable in under a
-- minute from the statement recorded above it.
--
-- Why they are dead: all_permutations has exactly one reader,
-- apps/works/src/useAllChecksPermutations.ts, which filters is_all_listed and
-- orders by rand_key. Every attribute filter in the OpenSea view is applied
-- CLIENT-SIDE over the fetched 900 rows (apps/works/src/App.tsx:414-417), so
-- the per-attribute indexes are never consulted. Confirmed against
-- pg_stat_user_indexes, whose counters are lifetime totals here
-- (pg_stat_database.stats_reset is null), not a recently-reset window:
--
--   idx_all_perm_total_cost    31 MB     0 scans
--   idx_all_perm_rand_key      17 MB    85 scans  (superseded by 058)
--   idx_all_perm_speed         11 MB     3 scans
--   idx_all_perm_shift        9.1 MB     0 scans
--   idx_all_perm_checks       8.7 MB   250 scans  (covered by listed_band)
--   idx_all_perm_gradient     8.4 MB     0 scans
--   idx_all_perm_color_band   8.4 MB     0 scans
--   idx_all_perm_fingerprint  7.9 MB     2 scans
--
-- CRITICALLY: the identically-named indexes on the sibling `permutations`
-- table are load-bearing and are NOT touched here. Server-side trait filtering
-- runs against `permutations` only (useGlobalTraitSearch.ts:28-33,
-- useBackgroundPermutations.ts:82) -- which is why permutations_total_cost_idx
-- has 637 scans while idx_all_perm_total_cost has 0. Do not "tidy up" the
-- sibling set by symmetry.
--
-- What is deliberately kept on all_permutations:
--   all_permutations_..._key   4-column UNIQUE, dedupes the nightly load
--   idx_all_perm_keeper_1/2    the webhook delete paths (6,836 / 7,295 scans)
--   idx_all_perm_listed_band   partial on abcd_checks, still 133 scans
--   idx_all_perm_listed_rand   the feed index added in 058
--
-- The bigserial id/PK drop that also belongs to this stage is held back for a
-- separate migration: it is the only irreversible piece (a column drop, and it
-- requires editing truncate_all_permutations to stop using RESTART IDENTITY).
--
-- CONCURRENTLY so no ACCESS EXCLUSIVE lock is taken on a live table. This means
-- the migration cannot run inside a transaction.

-- Recreate: CREATE INDEX idx_all_perm_total_cost ON all_permutations (total_cost);
DROP INDEX CONCURRENTLY IF EXISTS idx_all_perm_total_cost;

-- Recreate: CREATE INDEX idx_all_perm_rand_key ON all_permutations (rand_key);
DROP INDEX CONCURRENTLY IF EXISTS idx_all_perm_rand_key;

-- Recreate: CREATE INDEX idx_all_perm_speed ON all_permutations (abcd_speed);
DROP INDEX CONCURRENTLY IF EXISTS idx_all_perm_speed;

-- Recreate: CREATE INDEX idx_all_perm_shift ON all_permutations (abcd_shift);
DROP INDEX CONCURRENTLY IF EXISTS idx_all_perm_shift;

-- Recreate: CREATE INDEX idx_all_perm_checks ON all_permutations (abcd_checks);
DROP INDEX CONCURRENTLY IF EXISTS idx_all_perm_checks;

-- Recreate: CREATE INDEX idx_all_perm_gradient ON all_permutations (abcd_gradient);
DROP INDEX CONCURRENTLY IF EXISTS idx_all_perm_gradient;

-- Recreate: CREATE INDEX idx_all_perm_color_band ON all_permutations (abcd_color_band);
DROP INDEX CONCURRENTLY IF EXISTS idx_all_perm_color_band;

-- Recreate: CREATE INDEX idx_all_perm_fingerprint ON all_permutations (abcd_color_band, abcd_gradient, color_family);
DROP INDEX CONCURRENTLY IF EXISTS idx_all_perm_fingerprint;

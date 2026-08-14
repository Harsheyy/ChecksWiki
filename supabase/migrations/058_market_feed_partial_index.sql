-- supabase/migrations/058_market_feed_partial_index.sql
-- Stage 1 of docs/plans/upcoming/2026-08-14-permutations-merge-design.md
--
-- The OpenSea feed's only query — apps/works/src/useAllChecksPermutations.ts —
-- filters is_all_listed and orders by rand_key. The planner had nothing better
-- than the full idx_all_perm_rand_key, so it walked rand_key in order and threw
-- away 5 of every 6 rows: only 42,897 of 250,000 rows are listed. Measured in
-- production:
--
--   Limit  (actual time=4806.127..4897.636 rows=900)
--     ->  Index Scan using idx_all_perm_rand_key on all_permutations
--           (actual time=6.100..4896.834 rows=5900)
--           Filter: is_all_listed
--           Rows Removed by Filter: 28741
--   Execution Time: 4897.827 ms
--
-- A partial index on the same column, restricted to the rows the feed can
-- actually serve, removes the filter entirely: 4,898 ms -> 17 ms. It is also
-- ~1 MB against the full index's 17 MB, because it covers 17% of the table.
--
-- CONCURRENTLY so the hourly sync-market-prices UPDATE isn't locked out while
-- the index builds. This means the migration cannot run inside a transaction.
--
-- The now-redundant full idx_all_perm_rand_key is NOT dropped here — that is
-- Stage 2, kept separate so this migration is a pure addition with nothing to
-- roll back but a DROP INDEX.

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_all_perm_listed_rand
  ON all_permutations (rand_key)
  WHERE is_all_listed = true;

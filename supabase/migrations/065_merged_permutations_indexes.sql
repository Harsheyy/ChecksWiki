-- supabase/migrations/065_merged_permutations_indexes.sql
-- Stage 4 of docs/plans/upcoming/2026-08-14-permutations-merge-design.md
--
-- Re-points the indexes at the merged table. The trait-search indexes become
-- partial on tokenstr_count = 4 so they stay the size they were, instead of
-- growing to cover the 100k market rows that no server-side trait filter ever
-- touches — the OpenSea view filters client-side over its fetched page.
--
-- Both feeds also get a partial rand_key index, which is what makes their
-- paging queries index scans rather than filtered walks. 058 proved the
-- pattern on all_permutations: 4,898 ms -> 11 ms.
--
-- CONCURRENTLY throughout, so no ACCESS EXCLUSIVE lock is taken on a table that
-- is serving both live feeds. That means no transaction wrapper: each statement
-- stands alone, and a failure leaves a partial set that can simply be re-run.
--
-- Recreate statements for anything dropped are recorded above each DROP.

-- ── Feed paging ──────────────────────────────────────────────────────────────
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_perm_market_rand
  ON permutations (rand_key)
  WHERE tokenstr_count = 0 AND is_all_listed = true;

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_perm_tokenworks_rand
  ON permutations (rand_key)
  WHERE tokenstr_count = 4;

-- ── Trait search, scoped to Token Works ──────────────────────────────────────
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_perm_tw_color_band
  ON permutations (abcd_color_band) WHERE tokenstr_count = 4;
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_perm_tw_gradient
  ON permutations (abcd_gradient)   WHERE tokenstr_count = 4;
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_perm_tw_speed
  ON permutations (abcd_speed)      WHERE tokenstr_count = 4;
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_perm_tw_shift
  ON permutations (abcd_shift)      WHERE tokenstr_count = 4;
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_perm_tw_checks
  ON permutations (abcd_checks)     WHERE tokenstr_count = 4;
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_perm_tw_total_cost
  ON permutations (total_cost)      WHERE tokenstr_count = 4;
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_perm_tw_rank_score
  ON permutations (rank_score DESC) WHERE tokenstr_count = 4;
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_perm_tw_attrs_compound
  ON permutations (abcd_checks, abcd_color_band, abcd_gradient) WHERE tokenstr_count = 4;

-- ── Drop the full-table originals now superseded ─────────────────────────────
-- Recreate: CREATE INDEX idx_perm_abcd_color_band ON permutations (abcd_color_band);
DROP INDEX CONCURRENTLY IF EXISTS idx_perm_abcd_color_band;
-- Recreate: CREATE INDEX idx_perm_abcd_gradient ON permutations (abcd_gradient);
DROP INDEX CONCURRENTLY IF EXISTS idx_perm_abcd_gradient;
-- Recreate: CREATE INDEX idx_perm_abcd_speed ON permutations (abcd_speed);
DROP INDEX CONCURRENTLY IF EXISTS idx_perm_abcd_speed;
-- Recreate: CREATE INDEX idx_perm_abcd_shift ON permutations (abcd_shift);
DROP INDEX CONCURRENTLY IF EXISTS idx_perm_abcd_shift;
-- Recreate: CREATE INDEX idx_perm_abcd_checks ON permutations (abcd_checks);
DROP INDEX CONCURRENTLY IF EXISTS idx_perm_abcd_checks;
-- Recreate: CREATE INDEX permutations_total_cost_idx ON permutations (total_cost);
DROP INDEX CONCURRENTLY IF EXISTS permutations_total_cost_idx;
-- Recreate: CREATE INDEX idx_perm_rank_score ON permutations (rank_score DESC);
DROP INDEX CONCURRENTLY IF EXISTS idx_perm_rank_score;
-- Recreate: CREATE INDEX idx_perm_attrs_compound ON permutations (abcd_checks, abcd_color_band, abcd_gradient);
DROP INDEX CONCURRENTLY IF EXISTS idx_perm_attrs_compound;
-- Recreate: CREATE INDEX idx_perm_rand_key ON permutations (rand_key);
DROP INDEX CONCURRENTLY IF EXISTS idx_perm_rand_key;

-- Kept as full-table indexes: permutations_pkey, the 4-column UNIQUE (dedupes
-- both nightly loads), and idx_perm_keeper_1_id / idx_perm_keeper_2_id, which
-- serve the webhook delete paths across both sources.

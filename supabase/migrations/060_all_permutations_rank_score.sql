-- supabase/migrations/060_all_permutations_rank_score.sql
-- Stage 3 of docs/plans/upcoming/2026-08-14-permutations-merge-design.md
--
-- `permutations` has carried rank_score since 009; all_permutations never did,
-- because market permutations were generated blind to quality. Stage 3 applies
-- the same eligibility rule to both feeds (low band or gradient), so the market
-- side needs the same column.
--
-- Definition is unchanged from 009 so the two tables stay comparable, which
-- matters because Stage 4 merges them into one:
--   score = (gradient_count x 4) + rarity_score
--   rarity: Twenty=1, Ten=2, Five=3, One=4 per check (max 16)
--   gradient: +4 per check with gradient != 'None' (max 16)
--   range: 0 -> 32
--
-- DEFAULT 0 is a non-volatile default, so PostgreSQL 11+ stores it in the
-- catalog rather than rewriting all 250,000 rows. Existing rows read back 0
-- until the next nightly run replaces them wholesale.
--
-- No index. Nothing orders by rank_score on this table yet -- adding one now
-- would repeat the mistake 059 just cleaned up, where eight indexes were built
-- for query paths that never materialised.

ALTER TABLE all_permutations
  ADD COLUMN IF NOT EXISTS rank_score smallint NOT NULL DEFAULT 0;

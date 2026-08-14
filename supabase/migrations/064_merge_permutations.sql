-- supabase/migrations/064_merge_permutations.sql
-- Stage 4 of docs/plans/upcoming/2026-08-14-permutations-merge-design.md
--
-- Merges all_permutations into `permutations`, discriminated by tokenstr_count.
--
-- ⚠ DEPLOY ORDER: THIS MIGRATION MUST NOT BE APPLIED BEFORE THE FRONTEND THAT
-- READS THE VIEWS IS LIVE.
--
-- Step 2 below moves 100k market rows into `permutations`. Any deployed build
-- that still reads the base table directly — as usePermutationsDB.ts did at
-- lines 255/262 before this change — will serve those market composites in the
-- Token Works feed, where "Buy All 4" cannot work because sellTargetNFT only
-- covers tokens the TokenStrategy contract holds.
--
-- This happened in production on 2026-08-14: the migration was applied while
-- the frontend change was still an open PR, and roughly half the Token Works
-- feed became market composites until the market rows were deleted again.
-- Recovery was one DELETE only because all_permutations was still present.
--
-- Correct order: merge and deploy the frontend, confirm the new bundle is live,
-- then apply this.
--
-- `permutations` is the target because it already carries the trait-search
-- indexes (its unique constraint alone has 1.47M lifetime scans) and is the
-- smaller rewrite. all_permutations is NOT dropped here — it stays a week as
-- rollback, and a follow-up migration removes it.
--
-- ── Why tokenstr_count and not is_tokenstr ───────────────────────────────────
-- A boolean is exactly the column that breaks when composites start mixing a
-- TokenStrategy keeper with a market burner, which is a stated goal. The count
-- of TokenStrategy-owned tokens among the four answers today's questions —
-- 4 is Token Works, 0 is the market feed — and tomorrow's BETWEEN 1 AND 3,
-- with no migration. Same storage as a boolean, indexes identically.
--
-- ── The unique constraint still holds ────────────────────────────────────────
-- permutations_..._key is UNIQUE (keeper_1, burner_1, keeper_2, burner_2)
-- across the whole table. Today every row draws all four tokens from one pool
-- (is_tokenstr true or false, never both), so the two sources cannot generate
-- the same 4-tuple. THIS ASSUMPTION MUST BE REVISITED when mixed composites
-- land: a mixed row could collide with nothing today, but the invariant is
-- "one row per token 4-tuple", which stays correct only while a given 4-tuple
-- belongs to exactly one source.

BEGIN;

-- ── 1. Discriminator and the market-only columns ─────────────────────────────
-- DEFAULT 4 backfills the existing rows, which are all TokenStrategy, without
-- rewriting the table (non-volatile default, stored in the catalog). The
-- default is then dropped so nothing can silently inherit "Token Works" —
-- both populate scripts set the value explicitly.
ALTER TABLE permutations
  ADD COLUMN IF NOT EXISTS tokenstr_count smallint NOT NULL DEFAULT 4,
  ADD COLUMN IF NOT EXISTS color_family   smallint,
  ADD COLUMN IF NOT EXISTS is_all_listed  boolean  NOT NULL DEFAULT false;

-- Existing Token Works rows: "all four listed" is exactly what a non-null
-- total_cost has always meant on this table (populate-ranked sets total_cost
-- only when all four prices are present).
UPDATE permutations SET is_all_listed = (total_cost IS NOT NULL);

ALTER TABLE permutations ALTER COLUMN tokenstr_count DROP DEFAULT;

-- Staging must match: it was created by LIKE in 054, so later ALTERs to the
-- live table do not reach it.
ALTER TABLE permutations_staging
  ADD COLUMN IF NOT EXISTS tokenstr_count smallint NOT NULL DEFAULT 4,
  ADD COLUMN IF NOT EXISTS color_family   smallint,
  ADD COLUMN IF NOT EXISTS is_all_listed  boolean  NOT NULL DEFAULT false;

ALTER TABLE permutations_staging ALTER COLUMN tokenstr_count DROP DEFAULT;

-- ── 2. Move the market rows in ───────────────────────────────────────────────
-- First, repair the id sequence. swap_permutations() publishes with
-- `INSERT INTO permutations SELECT * FROM permutations_staging`, which carries
-- explicit id values across and so never advances the serial. The sequence has
-- therefore sat at 1 while live ids run to 100,000, and any INSERT that let the
-- sequence assign an id — including the one immediately below — would collide
-- on permutations_pkey. Latent until now because nothing inserted that way.
SELECT setval(
  pg_get_serial_sequence('permutations', 'id'),
  COALESCE((SELECT max(id) FROM permutations), 0) + 1,
  false
);

-- Columns are listed explicitly rather than SELECT *: the two tables order
-- their columns differently, and a positional insert would silently transpose
-- values.
INSERT INTO permutations (
  keeper_1_id, burner_1_id, keeper_2_id, burner_2_id,
  abcd_checks, abcd_color_band, abcd_gradient, abcd_speed, abcd_shift,
  total_cost, rand_key, computed_at, rank_score,
  tokenstr_count, color_family, is_all_listed
)
SELECT
  keeper_1_id, burner_1_id, keeper_2_id, burner_2_id,
  abcd_checks, abcd_color_band, abcd_gradient, abcd_speed, abcd_shift,
  total_cost, rand_key, computed_at, rank_score,
  0, color_family, is_all_listed
FROM all_permutations;

COMMIT;

-- ── 3. Read paths ────────────────────────────────────────────────────────────
-- The frontend reads these views, never the base table. The merge's one real
-- risk is that "Token Works composite" and "market composite" stop being
-- separated by the schema and start being separated by a WHERE clause every
-- query must remember; forgetting it in the Token Works path would surface
-- composites whose "Buy All 4" cannot work, because that calls sellTargetNFT
-- on the TokenStrategy contract for tokens it does not hold.
--
-- security_invoker so RLS evaluates as the calling role rather than the view
-- owner — without it these views would bypass the table's policy.
CREATE OR REPLACE VIEW tokenworks_permutations
  WITH (security_invoker = true) AS
  SELECT * FROM permutations WHERE tokenstr_count = 4;

-- is_all_listed stays in the market view even though generation now builds
-- only from listed checks: listings churn hourly while the table rebuilds
-- nightly, so this is what hides a row whose seller has withdrawn.
CREATE OR REPLACE VIEW market_permutations
  WITH (security_invoker = true) AS
  SELECT * FROM permutations WHERE tokenstr_count = 0 AND is_all_listed = true;

GRANT SELECT ON tokenworks_permutations, market_permutations TO anon, authenticated;

-- ── 4. Per-source staging swap ───────────────────────────────────────────────
-- Replaces swap_permutations() and swap_all_permutations(). Both nightly jobs
-- now share one staging table, so the clear and the swap are both scoped to a
-- tokenstr_count range: the market run uses (0,0), Token Works (4,4), and a
-- future mixed feed (1,3). Range scoping is what keeps the two jobs from
-- clobbering each other's rows if they ever overlap.
--
-- Same guarantees as 054: one transaction, so readers see the old set or the
-- new one and never a partial state; refuses to publish an empty staging
-- range, which is how a failed run presents. statement_timeout raised for the
-- reason 055 raised it — moving ~100k rows blows the default and would roll
-- the swap back, correctly keeping the old set live but never publishing.
CREATE OR REPLACE FUNCTION swap_permutation_source(p_min smallint, p_max smallint)
RETURNS bigint
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
SET statement_timeout = '600s'
AS $$
DECLARE
  n bigint;
BEGIN
  IF p_min IS NULL OR p_max IS NULL OR p_min < 0 OR p_max > 4 OR p_min > p_max THEN
    RAISE EXCEPTION 'swap_permutation_source: invalid range (%, %)', p_min, p_max;
  END IF;

  SELECT count(*) INTO n
  FROM permutations_staging
  WHERE tokenstr_count BETWEEN p_min AND p_max;

  IF n = 0 THEN
    RAISE EXCEPTION 'swap_permutation_source: staging is empty for range (%, %), refusing to publish an empty feed',
      p_min, p_max;
  END IF;

  DELETE FROM permutations WHERE tokenstr_count BETWEEN p_min AND p_max;

  INSERT INTO permutations (
    keeper_1_id, burner_1_id, keeper_2_id, burner_2_id,
    abcd_checks, abcd_color_band, abcd_gradient, abcd_speed, abcd_shift,
    total_cost, rand_key, computed_at, rank_score,
    tokenstr_count, color_family, is_all_listed
  )
  SELECT
    keeper_1_id, burner_1_id, keeper_2_id, burner_2_id,
    abcd_checks, abcd_color_band, abcd_gradient, abcd_speed, abcd_shift,
    total_cost, rand_key, computed_at, rank_score,
    tokenstr_count, color_family, is_all_listed
  FROM permutations_staging
  WHERE tokenstr_count BETWEEN p_min AND p_max;

  DELETE FROM permutations_staging WHERE tokenstr_count BETWEEN p_min AND p_max;

  RETURN n;
END;
$$;

-- Clears only the requested range, so an overlapping run cannot wipe the other
-- source's staged rows.
CREATE OR REPLACE FUNCTION truncate_permutations_staging_source(p_min smallint, p_max smallint)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  DELETE FROM permutations_staging WHERE tokenstr_count BETWEEN p_min AND p_max;
END;
$$;

REVOKE ALL ON FUNCTION swap_permutation_source(smallint, smallint)              FROM public;
REVOKE ALL ON FUNCTION truncate_permutations_staging_source(smallint, smallint) FROM public;
GRANT EXECUTE ON FUNCTION swap_permutation_source(smallint, smallint)              TO service_role;
GRANT EXECUTE ON FUNCTION truncate_permutations_staging_source(smallint, smallint) TO service_role;

-- ── 5. is_all_listed sync, now against the merged table ──────────────────────
-- Same change guard as 062, scoped to market rows. Token Works rows are not
-- touched: populate-ranked sets their total_cost at build time from
-- tokenstr prices, and sync-market-prices only refreshes market listings.
CREATE OR REPLACE FUNCTION sync_all_listed_permutations()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
SET statement_timeout = '5min'
AS $$
BEGIN
  UPDATE permutations p
  SET is_all_listed = v.listed,
      total_cost    = v.cost
  FROM all_checks k1,
       all_checks b1,
       all_checks k2,
       all_checks b2,
       LATERAL (
         SELECT
           (k1.eth_price IS NOT NULL AND b1.eth_price IS NOT NULL AND
            k2.eth_price IS NOT NULL AND b2.eth_price IS NOT NULL) AS listed,
           CASE
             WHEN k1.eth_price IS NOT NULL AND b1.eth_price IS NOT NULL AND
                  k2.eth_price IS NOT NULL AND b2.eth_price IS NOT NULL
             THEN k1.eth_price + b1.eth_price + k2.eth_price + b2.eth_price
             ELSE NULL
           END AS cost
       ) v
  WHERE p.tokenstr_count = 0
    AND k1.token_id = p.keeper_1_id
    AND b1.token_id = p.burner_1_id
    AND k2.token_id = p.keeper_2_id
    AND b2.token_id = p.burner_2_id
    AND (p.is_all_listed, p.total_cost) IS DISTINCT FROM (v.listed, v.cost);
END;
$$;

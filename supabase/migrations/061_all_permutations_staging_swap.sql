-- supabase/migrations/061_all_permutations_staging_swap.sql
-- Stage 3 of docs/plans/upcoming/2026-08-14-permutations-merge-design.md
--
-- Gives the market feed the crash-safety `permutations` got in 054.
--
-- Why: populate-market-permutations.ts called truncate_all_permutations() and
-- then inserted into the live table directly, so the OpenSea feed was empty for
-- the entire duration of every nightly run — and permanently empty if the run
-- died partway. 054 fixed exactly this for the Token Works feed after the
-- 2026-08-06 outage; the market side was never given the same treatment.
--
-- Must run after 060: `LIKE all_permutations` copies the table's shape as it
-- stands, and staging needs the rank_score column that 060 adds.
--
-- Note that LIKE copies neither indexes nor foreign keys, which is what we want:
-- staging takes bulk inserts with no index maintenance, and the four FKs to
-- all_checks are still enforced on the final INSERT into the live table.
--
-- This is deliberately throwaway. Stage 4 merges all_permutations into
-- `permutations` and replaces both swap functions with one range-scoped
-- swap_permutation_source(). It is worth building anyway: it removes a live
-- outage now rather than whenever Stage 4 lands.

CREATE TABLE IF NOT EXISTS all_permutations_staging
  (LIKE all_permutations INCLUDING DEFAULTS INCLUDING IDENTITY);

-- Bookkeeping, not public data: RLS on with no policy means only service_role
-- reaches it. Readers keep hitting all_permutations, which never sees a partial
-- state.
ALTER TABLE all_permutations_staging ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION truncate_all_permutations_staging()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  TRUNCATE TABLE all_permutations_staging RESTART IDENTITY;
END;
$$;

-- The swap. TRUNCATE + INSERT…SELECT in one function body is a single
-- transaction, so readers see either the old set or the new one — never an
-- empty table, never a half-written one.
--
-- Refuses to publish empty staging, for the same reason swap_permutations()
-- does: an empty result is how a failed run presents, and publishing it is the
-- outcome this exists to prevent.
--
-- statement_timeout is raised for the reason 055 raised it on
-- swap_permutations(): moving ~100k rows blows the default and rolls the swap
-- back, correctly keeping the old set live but never publishing the new one.
-- Scoped to this function so everything else still fails fast.
CREATE OR REPLACE FUNCTION swap_all_permutations()
RETURNS bigint
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
SET statement_timeout = '600s'
AS $$
DECLARE
  n bigint;
BEGIN
  SELECT count(*) INTO n FROM all_permutations_staging;

  IF n = 0 THEN
    RAISE EXCEPTION 'swap_all_permutations: staging is empty, refusing to publish an empty market feed';
  END IF;

  TRUNCATE TABLE all_permutations RESTART IDENTITY;
  INSERT INTO all_permutations SELECT * FROM all_permutations_staging;
  TRUNCATE TABLE all_permutations_staging RESTART IDENTITY;

  RETURN n;
END;
$$;

REVOKE ALL ON FUNCTION truncate_all_permutations_staging() FROM public;
REVOKE ALL ON FUNCTION swap_all_permutations()            FROM public;
GRANT EXECUTE ON FUNCTION truncate_all_permutations_staging() TO service_role;
GRANT EXECUTE ON FUNCTION swap_all_permutations()             TO service_role;

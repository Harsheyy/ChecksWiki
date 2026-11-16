-- Migration 093: drop objects nothing calls any more
--
-- ── Four functions ──────────────────────────────────────────────────────────
--
--   get_random_permutations        the feed reads get_feed_page (086)
--   swap_permutations              replaced by swap_permutation_source (064)
--   truncate_permutations          predates the staging swap (054)
--   truncate_permutations_staging  replaced by ..._staging_source (064)
--
-- Checked against every .rpc() call in apps/, backend/ and supabase/functions/
-- on 2026-11-15: none of the four is named. Two of them truncate a live table,
-- which is a poor thing to leave callable for no reason.
--
-- Dropped by name, across every overload, because several were redefined with
-- different argument lists over the years and prod has drifted from the
-- migrations before (see 051).
--
-- ── accelerator_mock_state ──────────────────────────────────────────────────
--
-- World-writable by design, and its own migration (072) says to drop it when
-- the contract ships. The contract shipped 2026-09-22 and the site runs chain
-- mode. The code that mirrored the mock into it is removed in the same change.
--
-- ⚠ DEPLOY ORDER. Apply AFTER the frontend that no longer reads the table is
-- live. The old bundle only touches it in mock mode with VITE_ACCELERATOR_DB=1,
-- and fails soft when the read errors, so the window is harmless, but there is
-- no reason to open it.

DO $$
DECLARE
  fn record;
BEGIN
  FOR fn IN
    SELECT p.oid::regprocedure AS signature
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.proname IN (
        'get_random_permutations',
        'swap_permutations',
        'truncate_permutations',
        'truncate_permutations_staging'
      )
  LOOP
    EXECUTE format('DROP FUNCTION %s', fn.signature);
  END LOOP;
END $$;

DROP TABLE IF EXISTS accelerator_mock_state;

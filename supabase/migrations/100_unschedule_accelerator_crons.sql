-- Migration 100: stop every cron job that calls an accelerator function
--
-- The Black Check Accelerator came off the site in December 2026 after the
-- contract exploit. sweep-accelerator, sync-accelerator and blkchk-stats are
-- deleted, so any job still calling them has to go too.
--
-- ⚠ DO NOT APPLY BEFORE HARSH APPROVES.
--
-- Matches on the command as well as the name, so a job scheduled by hand under
-- another name is caught. Safe to re-run, and a no-op for jobs already removed
-- by hand. Schedules only: no table or row is dropped.
--
-- To verify (expect zero rows):
--   SELECT jobid, jobname, schedule, active FROM cron.job
--   WHERE jobname IN ('sweep-accelerator', 'sync-accelerator')
--      OR command ~* '(sweep-accelerator|sync-accelerator|blkchk-stats)';

DO $$
DECLARE
  job record;
BEGIN
  FOR job IN
    SELECT jobid FROM cron.job
    WHERE jobname IN ('sweep-accelerator', 'sync-accelerator')
       OR command ~* '(sweep-accelerator|sync-accelerator|blkchk-stats)'
  LOOP
    PERFORM cron.unschedule(job.jobid);
  END LOOP;
END $$;

-- Migration 079: schedule sync-accelerator hourly at :35
--
-- Five minutes after sync-checkmath at :30, so the goal it samples is the
-- freshest one. Sampling hourly against an hourly-updating goal is close to
-- lossless: the goal only changes when checkmath does. The residual error is
-- deposits landing between the sample and the next goal change, which get
-- measured against the newer goal.
--
-- Requires ACCELERATOR_ADDRESS secret set in:
--   Supabase dashboard -> Edge Functions -> Secrets
-- Until it is, the function returns 503 accelerator_address_unset and writes
-- nothing, which is the correct behaviour before the contract is deployed.
--
-- To remove:   SELECT cron.unschedule('sync-accelerator');
-- To run now:  POST https://wfumeshdazbstfseytcf.supabase.co/functions/v1/sync-accelerator

select cron.schedule(
  'sync-accelerator',
  '35 * * * *',
  $$
  select
    net.http_post(
      url     := 'https://wfumeshdazbstfseytcf.supabase.co/functions/v1/sync-accelerator',
      headers := '{"Content-Type": "application/json"}'::jsonb,
      body    := '{}'::jsonb
    ) as request_id;
  $$
);

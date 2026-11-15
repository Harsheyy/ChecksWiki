-- Migration 091: send the cron secret to the two accelerator jobs
--
-- sync-accelerator and sweep-accelerator were scheduled (079, 080) without the
-- x-cron-secret header the other four jobs send, and neither function checked
-- for one. sweep-accelerator holds a hot wallet key: `execute` is
-- permissionless and the function simulates before it sends, so the exposure
-- was never theft, but anyone with the URL could make it spend RPC quota and
-- gas-estimate on demand.
--
-- ⚠ DEPLOY ORDER. Apply this migration FIRST, then deploy the two functions.
-- The header is ignored by the old code, so the jobs keep working in between.
-- The other way round, both jobs 401 every run until this lands.
--
-- Uses the same Vault secret as migration 025 (`cron_secret`); nothing new to
-- create.

DO $$ BEGIN PERFORM cron.unschedule('sync-accelerator');  EXCEPTION WHEN OTHERS THEN NULL; END $$;
DO $$ BEGIN PERFORM cron.unschedule('sweep-accelerator'); EXCEPTION WHEN OTHERS THEN NULL; END $$;

-- sync-accelerator: hourly at :35 (matches migration 079)
select cron.schedule(
  'sync-accelerator',
  '35 * * * *',
  $$
  select
    net.http_post(
      url     := 'https://wfumeshdazbstfseytcf.supabase.co/functions/v1/sync-accelerator',
      headers := jsonb_build_object(
        'Content-Type',  'application/json',
        'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret')
      ),
      body    := '{}'::jsonb
    ) as request_id;
  $$
);

-- sweep-accelerator: every five minutes (matches migration 080)
select cron.schedule(
  'sweep-accelerator',
  '*/5 * * * *',
  $$
  select
    net.http_post(
      url     := 'https://wfumeshdazbstfseytcf.supabase.co/functions/v1/sweep-accelerator',
      headers := jsonb_build_object(
        'Content-Type',  'application/json',
        'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret')
      ),
      body    := '{}'::jsonb
    ) as request_id;
  $$
);

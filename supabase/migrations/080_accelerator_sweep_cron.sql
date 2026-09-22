-- Migration 080: schedule sweep-accelerator every five minutes
--
-- The pool cannot sweep itself. `execute` needs Seaport fulfilment calldata,
-- which OpenSea mints off-chain for a named fulfiller, so the deposit that
-- crosses the funding line has nothing on-chain to trigger the purchase with.
-- Something off-chain has to press the button.
--
-- This is NOT an operator. `execute` stays permissionless and the contract does
-- not know this job exists: if the key is lost or this schedule is removed, any
-- depositor can still sweep their own pool and any stranger can still expire
-- it. What this removes is a funded pool sitting unswept because nobody
-- happened to be watching.
--
-- Five minutes rather than hourly because the window is the thing being raced:
-- listings get sniped, and the sooner a funded pool buys, the likelier its plan
-- is still fillable. A run with nothing to do is two contract reads.
--
-- Requires, in Supabase dashboard -> Edge Functions -> Secrets:
--   ACCELERATOR_ADDRESS       the deployed contract
--   SWEEP_BOT_PRIVATE_KEY     a hot wallet, NOT the deployer key
--   SWEEP_MAX_BASEFEE_GWEI    optional, defaults to 50
-- Until the key is set the function returns 503 and writes nothing.
--
-- To remove:   SELECT cron.unschedule('sweep-accelerator');

select cron.schedule(
  'sweep-accelerator',
  '*/5 * * * *',
  $$
  select
    net.http_post(
      url     := 'https://wfumeshdazbstfseytcf.supabase.co/functions/v1/sweep-accelerator',
      headers := '{"Content-Type": "application/json"}'::jsonb,
      body    := '{}'::jsonb
    ) as request_id;
  $$
);

-- Migration 094: recipe_mint_unlocks
--
-- The `recipes` edge function hands out a recipe's four token ids in two
-- cases: someone paid to open it, or someone is minting the composite blind
-- from the locked panel. The second is free on purpose, since a mint has to
-- name its tokens whatever the buyer paid for. This table is what stops that
-- from being a free way to read every recipe: one row per wallet, recipe and
-- UTC day, and the function refuses a wallet's eleventh different recipe in a
-- day.
--
-- Written and read only by the function, under service_role.
--
-- Apply BEFORE deploying `recipes`. Nothing else touches the table.

CREATE TABLE IF NOT EXISTS recipe_mint_unlocks (
  wallet_address text        NOT NULL,
  handle         text        NOT NULL,
  day            date        NOT NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (wallet_address, day, handle)
);
ALTER TABLE recipe_mint_unlocks ENABLE ROW LEVEL SECURITY;

-- Only today's rows are ever read; a week is kept for looking into abuse.
DO $$ BEGIN PERFORM cron.unschedule('prune-recipe-mint-unlocks'); EXCEPTION WHEN OTHERS THEN NULL; END $$;
select cron.schedule(
  'prune-recipe-mint-unlocks',
  '25 4 * * *',
  $$ delete from recipe_mint_unlocks where day < current_date - 7; $$
);

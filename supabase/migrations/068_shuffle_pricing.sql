-- supabase/migrations/068_shuffle_pricing.sql
-- Safe to re-run: DROP/ADD CONSTRAINT IF EXISTS, ON CONFLICT upsert
--
-- Adds a 'shuffle' action (0.5 credits) for re-rolling an existing Search
-- result set. Until now shuffle was free: Token ID and Wallet searches paid
-- search_query once at submit and could then re-permute the same tokens
-- indefinitely (rate-limited to one shuffle per minute, but not priced).
--
-- Priced as its own action rather than reusing search_query so the two can be
-- retuned independently in pricing_config without a redeploy — a shuffle
-- re-permutes tokens already fetched, which is not the same unit of work as
-- an initial search even though both currently cost 0.5.
--
-- charge_credits (034/038) looks the price up from pricing_config generically,
-- so no function change is needed — only the two CHECK constraints that
-- enumerate valid action types, plus the price row itself.
--
-- DEPLOY ORDER: apply this BEFORE shipping the frontend that charges for
-- shuffle. Deployed code calling charge_credits with an action type that has
-- no pricing_config row gets 'unknown_action_type' back, which surfaces to the
-- user as a failed shuffle.

ALTER TABLE pricing_config DROP CONSTRAINT IF EXISTS pricing_config_action_type_check;
ALTER TABLE pricing_config ADD CONSTRAINT pricing_config_action_type_check
  CHECK (action_type IN ('search_query', 'recipe_view', 'pattern_query', 'shuffle'));

ALTER TABLE credit_charges DROP CONSTRAINT IF EXISTS credit_charges_action_type_check;
ALTER TABLE credit_charges ADD CONSTRAINT credit_charges_action_type_check
  CHECK (action_type IN ('search_query', 'recipe_view', 'pattern_query', 'shuffle'));

INSERT INTO pricing_config (action_type, price_credits) VALUES ('shuffle', 0.5)
ON CONFLICT (action_type) DO UPDATE SET price_credits = EXCLUDED.price_credits;

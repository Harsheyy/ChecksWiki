-- 070_five_dollar_package.sql
--
-- Adds a $5 credit package.
--
-- This row MUST exist before the UI offers $5, and that ordering is not
-- cosmetic. credits-webhook matches an incoming transfer against
-- pricing_packages within a 5% tolerance and, on no match, logs a warning and
-- credits nothing (index.ts, "doesn't match any known package"). So a UI
-- offering $5 against a table without a $5 row takes the user's ETH and gives
-- them nothing back — a silent loss, not a failed transaction.
--
-- $10/$25/$50 are deliberately left in place. The UI shows the three cheapest
-- tiers, but a transfer at any listed amount still credits correctly, so a
-- payment already in flight at deploy time cannot be stranded.
--
-- Credits stay 1:1 with USD, matching every existing row.

INSERT INTO pricing_packages (usd_amount, credits)
VALUES (5, 5)
ON CONFLICT (usd_amount) DO NOTHING;

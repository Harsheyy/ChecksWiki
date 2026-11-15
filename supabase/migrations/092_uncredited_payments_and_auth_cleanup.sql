-- Migration 092: record payments that could not be credited, and prune auth rows
--
-- ── uncredited_payments ─────────────────────────────────────────────────────
--
-- credits-webhook used to log and return 200 when ETH arrived that it could not
-- turn into credits. The money was received, nothing was credited, and the only
-- trace was a line in the function log. This table is that trace, kept:
--
--   no_package_match  the USD value was not within tolerance of any package
--   contract_sender   the ETH came from a contract (a Safe, a relayer). Sign-in
--                     recovers an EOA signature, so a contract address can
--                     never spend credits; crediting it would hide the problem
--                     rather than solve it.
--
-- Rows are resolved by hand: credit the right wallet or refund, then set
-- resolved_at. Written only by the webhook under service_role.
--
-- Safe to apply before or after the function is deployed: the old function
-- never touches the table, the new one requires it.

CREATE TABLE IF NOT EXISTS uncredited_payments (
  tx_hash       text        PRIMARY KEY,
  from_address  text        NOT NULL,
  wei_amount    numeric     NOT NULL,
  usd_value     numeric,
  reason        text        NOT NULL CHECK (reason IN ('no_package_match', 'contract_sender')),
  resolved_at   timestamptz,
  note          text,
  created_at    timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE uncredited_payments ENABLE ROW LEVEL SECURITY;

-- ── auth row cleanup ────────────────────────────────────────────────────────
--
-- siwe_nonces gains a row per sign-in attempt and loses one only when the
-- sign-in completes; wallet_sessions never loses any. Both are checked against
-- their own timestamps, so an expired row is dead weight. A nonce is good for
-- minutes, so an hour is generous. Sessions are kept a day past expiry so a
-- "why was I signed out" question can still be answered.

DO $$ BEGIN PERFORM cron.unschedule('prune-auth-rows'); EXCEPTION WHEN OTHERS THEN NULL; END $$;

select cron.schedule(
  'prune-auth-rows',
  '20 4 * * *',
  $$
  delete from siwe_nonces     where created_at < now() - interval '1 hour';
  delete from wallet_sessions where expires_at < now() - interval '1 day';
  $$
);

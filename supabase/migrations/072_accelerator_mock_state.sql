-- supabase/migrations/072_accelerator_mock_state.sql
-- Shared state for the accelerator mock, so the pool can be exercised before
-- the contract is deployed.
--
-- The accelerator's store is in-memory: every refresh resets it, and two
-- people reviewing it never see the same pool. That is fine for a sketch and
-- useless for testing a lifecycle that spans a 72-hour window and several
-- participants. This table gives the mock somewhere to keep its state so it
-- survives a reload and can be looked at by more than one person.
--
-- ── Deliberately NOT the spec 3 tables ───────────────────────────────────────
--
-- accelerator_pools / accelerator_pool_holders (spec 3) are the real thing:
-- written only by the indexer under service_role, read by everyone, and the
-- record of pools that actually ran. Pointing the mock at them would mean
-- opening them to browser writes and mixing invented pools into the history
-- they exist to report. So the mock gets its own table, obviously named, with
-- one job.
--
-- ── This table is world-writable, on purpose ─────────────────────────────────
--
-- The mock has no wallet signatures and no server: the browser is the only
-- writer, so anon has to be able to write. That is acceptable for exactly one
-- reason — nothing here is authoritative. It holds a JSON document describing
-- a pretend pool. The worst case is that someone scribbles on a demo.
--
-- DROP THIS TABLE when the contract ships. Its whole reason to exist is that
-- there is nothing real to read yet:
--
--   DROP TABLE accelerator_mock_state;

CREATE TABLE IF NOT EXISTS accelerator_mock_state (
  -- Single row. There is one mock, not one per user: the point is that two
  -- people see the same pool.
  id         smallint    PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  -- The whole store snapshot. Deliberately a document rather than columns:
  -- the mock's shape changes with the design, and a schema that has to keep up
  -- with a mock is a schema that will be wrong.
  state      jsonb       NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE accelerator_mock_state ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "public read accelerator_mock_state" ON accelerator_mock_state;
CREATE POLICY "public read accelerator_mock_state"
  ON accelerator_mock_state FOR SELECT USING (true);

DROP POLICY IF EXISTS "public write accelerator_mock_state" ON accelerator_mock_state;
CREATE POLICY "public write accelerator_mock_state"
  ON accelerator_mock_state FOR INSERT WITH CHECK (id = 1);

DROP POLICY IF EXISTS "public update accelerator_mock_state" ON accelerator_mock_state;
CREATE POLICY "public update accelerator_mock_state"
  ON accelerator_mock_state FOR UPDATE USING (id = 1) WITH CHECK (id = 1);

COMMENT ON TABLE accelerator_mock_state IS
  'Mock-only shared state for apps/accelerator. World-writable by design; nothing here is authoritative. Drop when the accelerator contract ships.';

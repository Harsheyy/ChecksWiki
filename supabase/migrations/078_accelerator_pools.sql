-- Migration 078: accelerator pool index (spec 3)
--
-- The chain is the source of truth; this is a cache. Claims and payouts must
-- never depend on it being correct or current.
--
-- Its reason to exist is the three goal columns. The funding target is
-- `checkmath quote x (1 + buffer)` and the quote moves hourly, so a pool can
-- activate against a 9 ETH target, watch listings get sniped until the target
-- is 12, and expire having raised 8. Reported as "raised 8 of 12" that looks
-- like a pool nobody wanted; it was at 89% of its goal at one point and lost to
-- the market. None of it can be reconstructed after the fact, which is why this
-- lands before the contract does.
--
-- Written only by sync-accelerator under service_role. Public read.
--
-- Wei is numeric(78,0), never bigint: bigint maxes out near 9.2 ETH in wei and
-- a 10 ETH pool would overflow it silently.

CREATE TABLE IF NOT EXISTS accelerator_pools (
  pool_id                bigint      PRIMARY KEY,

  -- Matches the contract's own State enum. One vocabulary across contract, DB
  -- and UI, so there is no mapping layer to drift. Inactive is absent on
  -- purpose: a pool is indexed from its first deposit, not from creation.
  status                 text        NOT NULL
                                     CHECK (status IN ('Active','Distributed','Refunding')),
  activated_at           timestamptz,
  closed_at              timestamptz,

  goal_at_activation_wei numeric(78,0),
  goal_at_close_wei      numeric(78,0),
  raised_wei             numeric(78,0) NOT NULL DEFAULT 0,

  -- Basis points of raised/goal, so 8900 = 89%. Exceeds 10000 when overfunded.
  -- A RUNNING MAX, never recomputed from current values: the peak is usually
  -- in the past, and recomputing it would erase exactly what it records.
  peak_funding_bps       integer       NOT NULL DEFAULT 0,

  eth_spent_wei          numeric(78,0),
  blkchk_minted          numeric(78,0),
  fee_units              numeric(78,0),
  final_token_id         bigint,

  -- Derived from artwork rather than chain state, and computed client-side
  -- today. Left null by the indexer rather than guessed.
  final_color_index      smallint,
  executed_plan          jsonb,

  refund_reason          text,
  holder_count           integer     NOT NULL DEFAULT 0,
  updated_at             timestamptz NOT NULL DEFAULT now()
);

-- History is read newest-first, with the live pool (closed_at IS NULL) on top.
CREATE INDEX IF NOT EXISTS idx_accelerator_pools_closed_at
  ON accelerator_pools (closed_at DESC NULLS FIRST);

CREATE TABLE IF NOT EXISTS accelerator_pool_holders (
  pool_id       bigint  NOT NULL REFERENCES accelerator_pools(pool_id) ON DELETE CASCADE,
  address       text    NOT NULL,
  deposited_wei numeric(78,0) NOT NULL,
  claimed       boolean NOT NULL DEFAULT false,
  PRIMARY KEY (pool_id, address)
);

ALTER TABLE accelerator_pools        ENABLE ROW LEVEL SECURITY;
ALTER TABLE accelerator_pool_holders ENABLE ROW LEVEL SECURITY;

-- Public read, and deliberately NO write policy for anon or authenticated:
-- the indexer writes under service_role, which bypasses RLS. Note that
-- accelerator_mock_state (072) is world-writable by design — these tables are
-- the opposite, and must stay that way once real money is indexed here.
DROP POLICY IF EXISTS "public read accelerator_pools" ON accelerator_pools;
CREATE POLICY "public read accelerator_pools" ON accelerator_pools FOR SELECT USING (true);

DROP POLICY IF EXISTS "public read accelerator_pool_holders" ON accelerator_pool_holders;
CREATE POLICY "public read accelerator_pool_holders" ON accelerator_pool_holders FOR SELECT USING (true);

COMMENT ON TABLE accelerator_pools IS
  'Accelerator pool history. The chain is the source of truth; this is a cache whose reason to exist is the goal columns, which cannot be reconstructed after a pool closes. Written only by the sync-accelerator edge function under service_role.';

COMMENT ON COLUMN accelerator_pools.peak_funding_bps IS
  'Running max of raised/goal in basis points. Never recomputed from current values — the peak is usually in the past.';

COMMENT ON TABLE accelerator_pool_holders IS
  'Positions per pool, mirrored from contract state. Not authoritative: a claim is settled by the contract, never by this row.';

-- supabase/migrations/073_blkchk_stats.sql
-- Cache for $BLKCHK holder statistics.
--
-- Etherscan publishes a holder count on the token page, but the endpoints
-- that expose it (tokenholdercount, tokeninfo) are API Pro. The number is
-- instead derived by the blkchk-stats edge function, which replays every
-- Transfer log — free on the same key — and counts addresses left with a
-- positive balance.
--
-- Cached because replaying the log history costs three Etherscan requests and
-- the accelerator asks for this on every page load, while the number itself
-- moves a few times a week.

CREATE TABLE IF NOT EXISTS blkchk_stats (
  -- One row. There is one token.
  id          smallint    PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  holders     integer     NOT NULL,
  -- numeric, not bigint: 18-decimal supply overflows bigint above ~9.2 tokens.
  supply_wei  numeric(78,0) NOT NULL,
  -- How many Transfer events the count was derived from, so a wrong answer
  -- can be told apart from a truncated walk.
  transfers   integer     NOT NULL DEFAULT 0,
  computed_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE blkchk_stats ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "public read blkchk_stats" ON blkchk_stats;
CREATE POLICY "public read blkchk_stats" ON blkchk_stats FOR SELECT USING (true);

COMMENT ON TABLE blkchk_stats IS
  'Derived $BLKCHK holder count and supply. Written only by the blkchk-stats edge function under service_role.';

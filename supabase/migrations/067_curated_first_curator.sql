-- supabase/migrations/067_curated_first_curator.sql
-- Safe to re-run: DROP ... IF EXISTS + CREATE OR REPLACE throughout.
--
-- Surfaces *who* first curated a recipe. No new columns: curated_likes already
-- records (wallet_address, created_at) per like, so the first curator is simply
-- the earliest like on an output.
--
-- Attribution is derived live rather than frozen on curated_outputs. If the
-- original curator unlikes, credit moves to the earliest remaining liker —
-- which matches how toggle_like already deletes the whole curated_outputs row
-- once its last like goes away.

-- ── RPC: get_curated_outputs ─────────────────────────────────────────────────
-- Adds first_curator / first_curated_at. Everything else is unchanged from 031.
-- DROP is required because the return type changes.

DROP FUNCTION IF EXISTS get_curated_outputs(text,boolean,smallint,text,text,text,text,integer,integer);

CREATE OR REPLACE FUNCTION get_curated_outputs(
  p_wallet       text     DEFAULT NULL,
  p_wallet_only  boolean  DEFAULT false,
  p_checks       smallint DEFAULT NULL,
  p_color_band   text     DEFAULT NULL,
  p_gradient     text     DEFAULT NULL,
  p_speed        text     DEFAULT NULL,
  p_shift        text     DEFAULT NULL,
  p_limit        int      DEFAULT 200,
  p_offset       int      DEFAULT 0
)
RETURNS TABLE (
  id               bigint,
  keeper_1_id      bigint,
  burner_1_id      bigint,
  keeper_2_id      bigint,
  burner_2_id      bigint,
  abcd_checks      smallint,
  abcd_color_band  text,
  abcd_gradient    text,
  abcd_speed       text,
  abcd_shift       text,
  k1_struct        jsonb,
  b1_struct        jsonb,
  k2_struct        jsonb,
  b2_struct        jsonb,
  like_count       bigint,
  user_liked       boolean,
  first_liked_at   timestamptz,
  first_curator    text,
  first_curated_at timestamptz
)
LANGUAGE plpgsql
AS $$
BEGIN
  RETURN QUERY
  SELECT
    co.id,
    co.keeper_1_id,
    co.burner_1_id,
    co.keeper_2_id,
    co.burner_2_id,
    co.abcd_checks,
    co.abcd_color_band,
    co.abcd_gradient,
    co.abcd_speed,
    co.abcd_shift,
    co.k1_struct,
    co.b1_struct,
    co.k2_struct,
    co.b2_struct,
    COUNT(cl.id)::bigint                                   AS like_count,
    COALESCE(BOOL_OR(cl.wallet_address = p_wallet), false) AS user_liked,
    co.first_liked_at,
    -- HAVING COUNT(cl.id) > 0 below guarantees at least one like row, so the
    -- array is never empty and these are never NULL. cl.id breaks ties between
    -- likes sharing a created_at so attribution is stable across calls.
    (array_agg(cl.wallet_address ORDER BY cl.created_at, cl.id))[1] AS first_curator,
    MIN(cl.created_at)                                             AS first_curated_at
  FROM curated_outputs co
  LEFT JOIN curated_likes cl ON cl.output_id = co.id
  WHERE
    (p_checks     IS NULL OR co.abcd_checks     = p_checks)     AND
    (p_color_band IS NULL OR co.abcd_color_band = p_color_band) AND
    (p_gradient   IS NULL OR co.abcd_gradient   = p_gradient)   AND
    (p_speed      IS NULL OR co.abcd_speed      = p_speed)      AND
    (p_shift      IS NULL OR co.abcd_shift      = p_shift)
  GROUP BY co.id
  HAVING
    COUNT(cl.id) > 0
    AND (NOT p_wallet_only OR BOOL_OR(cl.wallet_address = p_wallet))
  ORDER BY like_count DESC, co.first_liked_at DESC, co.id DESC
  LIMIT p_limit OFFSET p_offset;
END;
$$;

-- ── RPC: get_like_summaries ──────────────────────────────────────────────────
-- Every curated recipe's like count + first curator, keyed by its four token
-- ids. The Explore / Search / Patterns grids have no like data of their own —
-- this is what lets them show "3 people liked this" on a card without a
-- per-card query. Deliberately unpaginated: the table only holds recipes
-- somebody has liked (42 rows as of this migration), and the whole point is a
-- single fetch the client can hold as a lookup map.

CREATE OR REPLACE FUNCTION get_like_summaries()
RETURNS TABLE (
  keeper_1_id   bigint,
  burner_1_id   bigint,
  keeper_2_id   bigint,
  burner_2_id   bigint,
  like_count    bigint,
  first_curator text
)
LANGUAGE sql
STABLE
AS $$
  SELECT
    co.keeper_1_id,
    co.burner_1_id,
    co.keeper_2_id,
    co.burner_2_id,
    COUNT(cl.id)::bigint AS like_count,
    (array_agg(cl.wallet_address ORDER BY cl.created_at, cl.id))[1] AS first_curator
  FROM curated_outputs co
  JOIN curated_likes cl ON cl.output_id = co.id
  GROUP BY co.id, co.keeper_1_id, co.burner_1_id, co.keeper_2_id, co.burner_2_id;
$$;

-- Explicit rather than inherited: 024_security_hardening.sql leaves the
-- "private by default" ALTER DEFAULT PRIVILEGES commented out, so these grants
-- are currently redundant — but they keep both RPCs reachable if that line is
-- ever uncommented.
GRANT EXECUTE ON FUNCTION get_like_summaries()                                          TO anon, authenticated;
GRANT EXECUTE ON FUNCTION get_curated_outputs(text,boolean,smallint,text,text,text,text,integer,integer) TO anon, authenticated;

-- Migration 095: close every anonymous path to a recipe's token ids
--
-- The OpenSea feed, Curated, trait search and pattern results charge credits to
-- open a recipe. Until now the four token ids arrived with every card and the
-- charge was a check the browser made on itself. The `recipes` edge function
-- now serves those cards as sealed handles and releases ids only on a
-- server-side charge. This migration removes the old ways in, which would
-- otherwise still be open to anyone holding the public key:
--
--   get_feed_page('market')        900 OpenSea-feed recipes per call
--   get_curated_outputs            every curated recipe, with its structs
--   get_like_summaries             every liked recipe
--   get_my_liked_keys              any wallet's liked recipes
--   curated_outputs, curated_likes the tables behind them, readable directly
--   toggle_like                    not a read, but it is now reached through
--                                  the function, which works out the traits
--                                  and structs itself instead of trusting the
--                                  caller's
--
-- get_feed_page('tokenworks') stays open: Token Works recipes are free.
--
-- ⚠ DEPLOY ORDER. Apply LAST, after all of these are live:
--   1. the `recipes`, `trait-search`, `pattern-recipes` and `mcp` functions
--   2. the works app and the landing page that read through `recipes`
-- The previous bundles call these functions directly as anon. Apply this
-- first and the OpenSea feed, Curated, every heart and the home page's curated
-- strip go empty until the new frontend lands.

-- ── get_feed_page: the market branch is for the service role only ───────────

CREATE OR REPLACE FUNCTION public.get_feed_page(
  p_source        text,                 -- 'tokenworks' | 'market'
  p_limit         integer DEFAULT 900,
  p_with_gradient boolean DEFAULT false -- background wall only
)
RETURNS TABLE(keeper_1_id bigint, burner_1_id bigint, keeper_2_id bigint, burner_2_id bigint,
              abcd_checks smallint, abcd_color_band text, abcd_gradient text,
              abcd_speed text, abcd_shift text, total_cost double precision)
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path TO 'public'
SET statement_timeout TO '8s'
AS $$
DECLARE
  lim integer := least(greatest(coalesce(p_limit, 900), 1), 900);
  n   bigint;
  off bigint;
BEGIN
  -- Two literal branches rather than one CASE predicate, so each can use its
  -- partial rand_key index (idx_perm_tokenworks_rand / idx_perm_market_rand).
  IF p_source = 'tokenworks' THEN
    SELECT count(*) INTO n FROM permutations p
    WHERE p.tokenstr_count = 4 AND (NOT p_with_gradient OR p.abcd_gradient <> 'None');
    off := CASE WHEN n > lim THEN floor(random() * (n - lim))::bigint ELSE 0 END;
    RETURN QUERY
    SELECT p.keeper_1_id, p.burner_1_id, p.keeper_2_id, p.burner_2_id, p.abcd_checks,
           p.abcd_color_band, p.abcd_gradient, p.abcd_speed, p.abcd_shift, p.total_cost
    FROM permutations p
    WHERE p.tokenstr_count = 4 AND (NOT p_with_gradient OR p.abcd_gradient <> 'None')
    ORDER BY p.rand_key OFFSET off LIMIT lim;
  ELSIF p_source = 'market' THEN
    -- The function is SECURITY DEFINER, so the caller's role is read from the
    -- request rather than from current_user. Opening a market recipe is paid;
    -- only the `recipes` function, which seals the ids, may read them.
    IF coalesce(auth.role(), '') <> 'service_role' THEN
      RAISE EXCEPTION 'get_feed_page: the market feed is served by the recipes function'
        USING ERRCODE = '42501';
    END IF;
    SELECT count(*) INTO n FROM permutations p
    WHERE p.tokenstr_count = 0 AND p.is_all_listed AND (NOT p_with_gradient OR p.abcd_gradient <> 'None');
    off := CASE WHEN n > lim THEN floor(random() * (n - lim))::bigint ELSE 0 END;
    RETURN QUERY
    SELECT p.keeper_1_id, p.burner_1_id, p.keeper_2_id, p.burner_2_id, p.abcd_checks,
           p.abcd_color_band, p.abcd_gradient, p.abcd_speed, p.abcd_shift, p.total_cost
    FROM permutations p
    WHERE p.tokenstr_count = 0 AND p.is_all_listed AND (NOT p_with_gradient OR p.abcd_gradient <> 'None')
    ORDER BY p.rand_key OFFSET off LIMIT lim;
  ELSE
    RAISE EXCEPTION 'get_feed_page: unknown source %', p_source;
  END IF;
END;
$$;

-- ── The curated functions: service role only ────────────────────────────────
--
-- By name across every overload: several were redefined with different
-- argument lists, and prod has drifted from the migrations before (see 051).

DO $$
DECLARE
  fn record;
BEGIN
  FOR fn IN
    SELECT p.oid::regprocedure AS signature
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.proname IN ('get_curated_outputs', 'get_like_summaries', 'get_my_liked_keys', 'toggle_like')
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn.signature);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', fn.signature);
  END LOOP;
END $$;

-- ── The tables behind them ──────────────────────────────────────────────────
--
-- RLS stays on with no policy, which is the convention for internal tables
-- (026): service_role bypasses it, everyone else reads nothing.

DROP POLICY IF EXISTS "public read curated_outputs" ON curated_outputs;
DROP POLICY IF EXISTS "public read curated_likes"   ON curated_likes;
REVOKE SELECT ON curated_outputs FROM anon, authenticated;
REVOKE SELECT ON curated_likes   FROM anon, authenticated;

-- 086_feed_page_rpc.sql
--
-- First half of making global trait search a server-side paid read.
--
-- The free feeds (Token Works, OpenSea, the search-page background wall) and
-- the paid global trait search all read the same `permutations` rows through
-- anon-readable views, so anyone with the public key could run the paid
-- search as a direct PostgREST query. The fix:
--   086 (this): the feeds read a server-chosen random page via get_feed_page,
--               and the `trait-search` edge function serves the paid search.
--   087:        revokes anon/authenticated SELECT on permutations and its three
--               views. Apply ONLY after the works app that reads get_feed_page
--               is live (deploy order — see schema-changes-need-deploy-order).
--
-- get_feed_page returns exactly what the feed hooks selected before. The
-- offset is chosen here, not by the caller, and there is no filter argument
-- beyond the background wall's "has a gradient", so it cannot be used as a
-- trait search.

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

REVOKE ALL ON FUNCTION public.get_feed_page(text, integer, boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_feed_page(text, integer, boolean) TO anon, authenticated, service_role;

-- 087_close_permutation_views.sql
--
-- Second half of 086: closes the composite rows to anon/authenticated, so the
-- paid global trait search can only run through the `trait-search` edge
-- function (which charges search_query in the same call).
--
-- !! DEPLOY ORDER: apply only once the works app that reads get_feed_page and
-- trait-search is live on explore.checks.wiki. The previous bundle reads these
-- views directly, and its feeds go empty the moment this runs.
--
-- What still reads them, all as service_role (unaffected): the sync and
-- webhook edge functions, the populate-* backend scripts, trait-search, and
-- get_feed_page (SECURITY DEFINER).

REVOKE SELECT ON public.searchable_permutations FROM anon, authenticated;
REVOKE SELECT ON public.tokenworks_permutations FROM anon, authenticated;
REVOKE SELECT ON public.market_permutations     FROM anon, authenticated;
REVOKE SELECT ON public.permutations            FROM anon, authenticated;
DROP POLICY IF EXISTS "public read" ON public.permutations;

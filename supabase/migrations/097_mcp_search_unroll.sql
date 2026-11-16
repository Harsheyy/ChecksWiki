-- search_composites now reserves a re-roll before charging (mcp_search_roll
-- with p_bump = true is atomic), so concurrent asks cannot all read the same
-- count and all ride one charge. This gives the slot back when the charge or
-- the search fails, so a failed ask does not use up a re-roll.

CREATE OR REPLACE FUNCTION public.mcp_search_unroll(p_search_key text)
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  UPDATE mcp_search_rolls SET served = greatest(served - 1, 0)
   WHERE user_id = auth.uid() AND search_key = p_search_key
     AND day = (now() AT TIME ZONE 'utc')::date;
$$;

REVOKE ALL ON FUNCTION public.mcp_search_unroll(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mcp_search_unroll(text) TO authenticated;

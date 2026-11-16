-- search_composites re-rolls: a paid search buys the first sample plus three
-- free re-rolls of the same filters that UTC day; the fifth ask charges again.
-- One row per (user, search, day), counting samples served. Called by the mcp
-- edge function as the signed-in user, so auth.uid() is the caller and no one
-- can read or bump another person's count.

CREATE TABLE IF NOT EXISTS public.mcp_search_rolls (
  user_id    uuid    NOT NULL,
  search_key text    NOT NULL,
  day        date    NOT NULL DEFAULT (now() AT TIME ZONE 'utc')::date,
  served     integer NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, search_key, day)
);

ALTER TABLE public.mcp_search_rolls ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.mcp_search_rolls FROM anon, authenticated;

-- p_bump = false: how many samples of this search were served today.
-- p_bump = true:  record one more, and return the new count. Also drops the
-- caller's rows from earlier days, so the table never outgrows one day.
CREATE OR REPLACE FUNCTION public.mcp_search_roll(p_search_key text, p_bump boolean)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid   uuid := auth.uid();
  v_today date := (now() AT TIME ZONE 'utc')::date;
  v_n     integer;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'not signed in';
  END IF;
  IF NOT p_bump THEN
    SELECT served INTO v_n FROM mcp_search_rolls
     WHERE user_id = v_uid AND search_key = p_search_key AND day = v_today;
    RETURN coalesce(v_n, 0);
  END IF;
  DELETE FROM mcp_search_rolls WHERE user_id = v_uid AND day < v_today;
  INSERT INTO mcp_search_rolls (user_id, search_key, day, served)
  VALUES (v_uid, p_search_key, v_today, 1)
  ON CONFLICT (user_id, search_key, day) DO UPDATE SET served = mcp_search_rolls.served + 1
  RETURNING served INTO v_n;
  RETURN v_n;
END;
$$;

REVOKE ALL ON FUNCTION public.mcp_search_roll(text, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mcp_search_roll(text, boolean) TO authenticated;

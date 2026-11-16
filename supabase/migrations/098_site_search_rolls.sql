-- Site trait search (trait-search fn) shuffles: a charge buys the first sample
-- plus three free shuffles of the same search; the next shuffle charges again.
-- Before this, reusing a search's key replayed its charge forever, and the
-- shuffle cooldown lived only in the browser.
--
-- One row per (wallet, search key). The key carries the client's random
-- per-search UUID, so nobody else can guess it to use up another wallet's
-- shuffles. No daily reset: a search's allowance does not refill overnight.
-- Service role only; the trait-search function checks the wallet's session
-- through charge_credits, and gives the slot back if that charge fails.

CREATE TABLE IF NOT EXISTS public.site_search_rolls (
  wallet_address text        NOT NULL,
  search_key     text        NOT NULL,
  served         integer     NOT NULL DEFAULT 0,
  updated_at     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (wallet_address, search_key)
);

ALTER TABLE public.site_search_rolls ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.site_search_rolls FROM anon, authenticated;

-- Reserve one sample; returns how many this search has now served, this one
-- included. Atomic, so concurrent shuffles each get their own slot. Prunes the
-- wallet's rows untouched for 30 days (by then the search is long abandoned).
CREATE OR REPLACE FUNCTION public.site_search_roll(p_wallet text, p_search_key text)
RETURNS integer
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE v_n integer;
BEGIN
  DELETE FROM site_search_rolls
   WHERE wallet_address = p_wallet AND updated_at < now() - interval '30 days';
  INSERT INTO site_search_rolls (wallet_address, search_key, served)
  VALUES (p_wallet, p_search_key, 1)
  ON CONFLICT (wallet_address, search_key)
  DO UPDATE SET served = site_search_rolls.served + 1, updated_at = now()
  RETURNING served INTO v_n;
  RETURN v_n;
END;
$$;

CREATE OR REPLACE FUNCTION public.site_search_unroll(p_wallet text, p_search_key text)
RETURNS void
LANGUAGE sql
SET search_path = public
AS $$
  UPDATE site_search_rolls SET served = greatest(served - 1, 0)
   WHERE wallet_address = p_wallet AND search_key = p_search_key;
$$;

REVOKE ALL ON FUNCTION public.site_search_roll(text, text)   FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.site_search_unroll(text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.site_search_roll(text, text)   TO service_role;
GRANT EXECUTE ON FUNCTION public.site_search_unroll(text, text) TO service_role;

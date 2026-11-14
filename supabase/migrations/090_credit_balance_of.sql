-- Read-only credit balance by address, for the homepage. A balance is not a
-- secret (it is derivable from the public ETH transfers that bought it), and
-- this returns nothing else. Spending still needs the SIWE / OAuth session.
-- wallet_credits stores addresses lowercase, so the argument is lowercased.

CREATE OR REPLACE FUNCTION public.credit_balance_of(p_wallet text)
RETURNS numeric
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT COALESCE(
    (SELECT balance_credits FROM wallet_credits WHERE wallet_address = lower(p_wallet)),
    0
  )
$$;

REVOKE ALL ON FUNCTION public.credit_balance_of(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.credit_balance_of(text) TO anon, authenticated;

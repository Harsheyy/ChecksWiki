-- 088_charge_credits_oauth.sql
--
-- Credit charges for the MCP server's paid tools. An MCP client (Claude etc.)
-- signs in through Supabase Auth's OAuth 2.1 server; the person approves it on
-- explore.checks.wiki/connect after Sign in with Ethereum, so the access token
-- the MCP server receives belongs to a Supabase user whose web3 identity IS
-- their wallet. These functions read that wallet from auth.identities for
-- auth.uid() — the caller never names a wallet, so a token can only ever
-- spend its own wallet's credits.
--
-- Same balances, same prices (pricing_config), same credit_charges ledger and
-- idempotency semantics as charge_credits (038/039). The only difference is
-- the proof of wallet ownership: the Supabase JWT instead of a siwe-verify
-- session token.
--
-- Becoming `authenticated` grants nothing anon lacks (checked 2026-11-13: no
-- policy or function is authenticated-only), so enabling web3 sign-in does
-- not widen access to anything but these two functions.

CREATE OR REPLACE FUNCTION public.oauth_wallet_address()
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public', 'auth' AS $$
  -- provider_id is 'web3:ethereum:<address>'; older GoTrue kept the
  -- address's casing, so normalise (credits are keyed lower-case).
  SELECT lower(substring(i.provider_id FROM '^web3:ethereum:(0x[0-9a-fA-F]{40})$'))
  FROM auth.identities i
  WHERE i.user_id = auth.uid() AND i.provider = 'web3'
    AND i.provider_id ~* '^web3:ethereum:0x[0-9a-f]{40}$'
  ORDER BY i.created_at
  LIMIT 1
$$;

CREATE OR REPLACE FUNCTION public.charge_credits_oauth(p_action_type text, p_idempotency_key text DEFAULT NULL)
RETURNS TABLE(success boolean, new_balance numeric, message text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE
  v_wallet         text := public.oauth_wallet_address();
  v_price          numeric;
  v_new_balance    numeric;
  v_replay_balance numeric;
BEGIN
  IF v_wallet IS NULL THEN
    RETURN QUERY SELECT false, NULL::numeric, 'no_wallet'::text;
    RETURN;
  END IF;

  IF p_idempotency_key IS NOT NULL THEN
    SELECT resulting_balance_credits INTO v_replay_balance
    FROM credit_charges WHERE wallet_address = v_wallet AND idempotency_key = p_idempotency_key;
    IF FOUND THEN
      -- 'replayed' (still success) so the MCP server can say "already paid"
      -- instead of "charged". charge_credits keeps returning 'ok'.
      RETURN QUERY SELECT true, v_replay_balance, 'replayed'::text;
      RETURN;
    END IF;
  END IF;

  SELECT price_credits INTO v_price FROM pricing_config WHERE action_type = p_action_type;
  IF v_price IS NULL THEN
    RETURN QUERY SELECT false, NULL::numeric, 'unknown_action_type'::text;
    RETURN;
  END IF;

  UPDATE wallet_credits
  SET balance_credits = balance_credits - v_price, updated_at = now()
  WHERE wallet_address = v_wallet AND balance_credits >= v_price
  RETURNING balance_credits INTO v_new_balance;

  IF NOT FOUND THEN
    RETURN QUERY SELECT false,
      COALESCE((SELECT balance_credits FROM wallet_credits WHERE wallet_address = v_wallet), 0),
      'insufficient_balance'::text;
    RETURN;
  END IF;

  INSERT INTO credit_charges (wallet_address, action_type, amount_credits, idempotency_key, resulting_balance_credits)
  VALUES (v_wallet, p_action_type, v_price, p_idempotency_key, v_new_balance);

  RETURN QUERY SELECT true, v_new_balance, 'ok'::text;
END;
$$;

CREATE OR REPLACE FUNCTION public.my_credit_balance()
RETURNS TABLE(wallet_address text, balance_credits numeric)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT w.addr, COALESCE((SELECT c.balance_credits FROM wallet_credits c WHERE c.wallet_address = w.addr), 0)
  FROM (SELECT public.oauth_wallet_address() AS addr) w
  WHERE w.addr IS NOT NULL
$$;

REVOKE ALL ON FUNCTION public.oauth_wallet_address()                FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.charge_credits_oauth(text, text)      FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.my_credit_balance()                   FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.oauth_wallet_address()             TO authenticated;
GRANT EXECUTE ON FUNCTION public.charge_credits_oauth(text, text)   TO authenticated;
GRANT EXECUTE ON FUNCTION public.my_credit_balance()                TO authenticated;

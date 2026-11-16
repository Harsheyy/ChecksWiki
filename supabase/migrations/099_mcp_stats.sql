-- Aggregates for the owner-only MCP stats page (checks.wiki/mcp/stats).
-- Called only by the `mcp-stats` edge function with the service role, after
-- it has checked the caller's SIWE session belongs to the owner wallet.
--
-- p_days:    7 / 30 for a window (with the previous window for deltas),
--            NULL for all time (prev is then NULL).
-- p_exclude: a wallet to leave out everywhere (the owner's own testing),
--            NULL to include everyone.

CREATE OR REPLACE FUNCTION public.mcp_stats(p_days integer, p_exclude text)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_ex    text        := lower(p_exclude);
  v_from  timestamptz := CASE WHEN p_days IS NULL THEN '-infinity'::timestamptz
                              ELSE now() - make_interval(days => p_days) END;
  v_pfrom timestamptz := CASE WHEN p_days IS NULL THEN NULL
                              ELSE now() - make_interval(days => 2 * p_days) END;
  v_out   jsonb;
BEGIN
  WITH calls AS (
    SELECT * FROM mcp_tool_calls c
    WHERE v_ex IS NULL OR c.wallet_address IS NULL OR lower(c.wallet_address) <> v_ex
  ),
  signups AS (
    SELECT oc.user_id, min(oc.granted_at) AS granted_at
    FROM auth.oauth_consents oc
    LEFT JOIN auth.identities i
      ON i.user_id = oc.user_id AND i.provider = 'web3'
    WHERE oc.revoked_at IS NULL
      AND (v_ex IS NULL OR i.provider_id IS NULL
           OR lower(substring(i.provider_id FROM '(0x[0-9a-fA-F]{40})$')) <> v_ex)
    GROUP BY oc.user_id
  ),
  cur AS (SELECT * FROM calls WHERE called_at >= v_from),
  prv AS (SELECT * FROM calls WHERE v_pfrom IS NOT NULL AND called_at >= v_pfrom AND called_at < v_from)
  SELECT jsonb_build_object(
    'generated_at', now(),
    'totals', jsonb_build_object(
      'calls',   (SELECT count(*) FROM cur),
      'wallets', (SELECT count(DISTINCT lower(wallet_address)) FROM cur),
      'signups', (SELECT count(*) FROM signups WHERE granted_at >= v_from),
      'credits', (SELECT coalesce(sum(credits_charged), 0) FROM cur),
      'errors',  (SELECT count(*) FILTER (WHERE NOT ok) FROM cur)
    ),
    'prev', CASE WHEN v_pfrom IS NULL THEN NULL ELSE jsonb_build_object(
      'calls',   (SELECT count(*) FROM prv),
      'wallets', (SELECT count(DISTINCT lower(wallet_address)) FROM prv),
      'signups', (SELECT count(*) FROM signups WHERE granted_at >= v_pfrom AND granted_at < v_from),
      'credits', (SELECT coalesce(sum(credits_charged), 0) FROM prv),
      'errors',  (SELECT count(*) FILTER (WHERE NOT ok) FROM prv)
    ) END,
    'daily', coalesce((
      SELECT jsonb_agg(d ORDER BY d.day) FROM (
        SELECT (called_at AT TIME ZONE 'utc')::date AS day,
               count(*) FILTER (WHERE tier = 'free') AS free,
               count(*) FILTER (WHERE tier = 'paid') AS paid,
               count(*) FILTER (WHERE NOT ok)        AS errors,
               coalesce(sum(credits_charged), 0)     AS credits
        FROM cur GROUP BY 1
      ) d), '[]'::jsonb),
    'tools', coalesce((
      SELECT jsonb_agg(t ORDER BY t.calls DESC) FROM (
        SELECT tool,
               count(*) AS calls,
               count(*) FILTER (WHERE NOT ok) AS errors,
               round(percentile_cont(0.5) WITHIN GROUP (ORDER BY duration_ms))::int AS p50_ms,
               count(DISTINCT lower(wallet_address)) AS wallets,
               coalesce(sum(credits_charged), 0) AS credits
        FROM cur GROUP BY tool
      ) t), '[]'::jsonb),
    'clients', coalesce((
      SELECT jsonb_agg(c ORDER BY c.calls DESC) FROM (
        SELECT coalesce(client_name, 'unknown') AS client,
               count(*) AS calls,
               max(called_at) AS last_seen
        FROM cur GROUP BY 1
      ) c), '[]'::jsonb),
    'wallets', coalesce((
      SELECT jsonb_agg(w ORDER BY w.calls DESC) FROM (
        SELECT lower(wallet_address) AS wallet,
               count(*) AS calls,
               coalesce(sum(credits_charged), 0) AS credits,
               min(called_at) AS first_seen,
               max(called_at) AS last_seen
        FROM cur WHERE wallet_address IS NOT NULL
        GROUP BY 1 ORDER BY 2 DESC LIMIT 25
      ) w), '[]'::jsonb),
    'errors', coalesce((
      SELECT jsonb_agg(e ORDER BY e.called_at DESC) FROM (
        SELECT called_at, tool, coalesce(client_name, 'unknown') AS client, error
        FROM cur WHERE NOT ok ORDER BY called_at DESC LIMIT 50
      ) e), '[]'::jsonb)
  ) INTO v_out;
  RETURN v_out;
END;
$$;

REVOKE ALL ON FUNCTION public.mcp_stats(integer, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mcp_stats(integer, text) TO service_role;

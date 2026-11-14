-- MCP usage log. One row per tool call, written by the `mcp` edge function
-- with the service role, fire-and-forget. No IP or IP hash is stored:
-- anonymous free usage is counted by calls and client name only.
-- Read it through the views below in the Supabase dashboard.

CREATE TABLE IF NOT EXISTS public.mcp_tool_calls (
  id              bigserial   PRIMARY KEY,
  called_at       timestamptz NOT NULL DEFAULT now(),
  tool            text        NOT NULL,
  tier            text        NOT NULL CHECK (tier IN ('free', 'paid')),
  wallet_address  text,
  client_name     text,
  client_version  text,
  duration_ms     integer     NOT NULL,
  ok              boolean     NOT NULL,
  error           text,
  credits_charged numeric
);

CREATE INDEX IF NOT EXISTS mcp_tool_calls_called_at_idx ON public.mcp_tool_calls (called_at DESC);
CREATE INDEX IF NOT EXISTS mcp_tool_calls_tool_idx ON public.mcp_tool_calls (tool, called_at DESC);

ALTER TABLE public.mcp_tool_calls ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE VIEW public.mcp_usage_daily AS
SELECT
  date_trunc('day', called_at)::date               AS day,
  count(*)                                         AS calls,
  count(*) FILTER (WHERE NOT ok)                   AS errors,
  count(DISTINCT wallet_address)                   AS unique_wallets,
  count(DISTINCT client_name)                      AS unique_clients,
  coalesce(sum(credits_charged), 0)                AS credits_charged
FROM public.mcp_tool_calls
GROUP BY 1
ORDER BY 1 DESC;

CREATE OR REPLACE VIEW public.mcp_usage_by_tool AS
SELECT
  tool,
  count(*) FILTER (WHERE called_at > now() - interval '7 days')                AS calls_7d,
  count(*) FILTER (WHERE called_at > now() - interval '30 days')               AS calls_30d,
  count(*) FILTER (WHERE called_at > now() - interval '30 days' AND NOT ok)    AS errors_30d,
  percentile_cont(0.5) WITHIN GROUP (ORDER BY duration_ms)
    FILTER (WHERE called_at > now() - interval '30 days')                      AS p50_ms_30d,
  count(DISTINCT wallet_address) FILTER (WHERE called_at > now() - interval '30 days') AS unique_wallets_30d
FROM public.mcp_tool_calls
GROUP BY tool
ORDER BY calls_30d DESC;

CREATE OR REPLACE VIEW public.mcp_errors_recent AS
SELECT called_at, tool, tier, wallet_address, client_name, duration_ms, error
FROM public.mcp_tool_calls
WHERE NOT ok
ORDER BY called_at DESC
LIMIT 100;

-- Views run with their owner's rights, so lock them down explicitly.
REVOKE ALL ON public.mcp_tool_calls   FROM anon, authenticated;
REVOKE ALL ON public.mcp_usage_daily  FROM anon, authenticated;
REVOKE ALL ON public.mcp_usage_by_tool FROM anon, authenticated;
REVOKE ALL ON public.mcp_errors_recent FROM anon, authenticated;
REVOKE ALL ON SEQUENCE public.mcp_tool_calls_id_seq FROM anon, authenticated;

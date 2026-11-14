// Usage logging for MCP tool calls: one mcp_tool_calls row per call (089).
//
// Pure and dependency-free so it can be unit-tested from the root vitest
// suite (tests/mcp-usage.test.ts). The insert itself is supplied by index.ts
// as `log`, which must not block the response; anything it throws is
// swallowed here so a logging failure can never fail a tool call.
//
// No IP or IP hash is recorded. Anonymous free usage is counted by calls and
// client name only.

export interface CallRow {
  tool: string
  tier: 'free' | 'paid'
  wallet_address: string | null
  client_name: string | null
  client_version: string | null
  duration_ms: number
  ok: boolean
  error: string | null
  credits_charged: number | null
}

export interface UsageCtx {
  tier: 'free' | 'paid'
  wallet: string | null
  client: { name?: string; version?: string }
  log: (row: CallRow) => void
}

interface ToolResult {
  content: { type: 'text'; text: string }[]
  isError?: boolean
  structuredContent?: Record<string, unknown>
}

const MAX_ERROR = 500

export function toCallRow(
  tool: string,
  ctx: UsageCtx,
  startedMs: number,
  endedMs: number,
  outcome: { ok: boolean; error?: string; creditsCharged?: number },
): CallRow {
  return {
    tool,
    tier: ctx.tier,
    wallet_address: ctx.wallet,
    client_name: ctx.client.name ?? null,
    client_version: ctx.client.version ?? null,
    duration_ms: Math.max(0, Math.round(endedMs - startedMs)),
    ok: outcome.ok,
    error: outcome.error ? outcome.error.slice(0, MAX_ERROR) : null,
    credits_charged: outcome.creditsCharged ?? null,
  }
}

function safeLog(ctx: UsageCtx, row: CallRow) {
  try {
    ctx.log(row)
  } catch (e) {
    console.error('mcp usage log:', e instanceof Error ? e.message : e)
  }
}

export function withUsage<A, R extends ToolResult>(
  tool: string,
  ctx: UsageCtx,
  handler: (args: A, extra?: unknown) => Promise<R>,
): (args: A, extra?: unknown) => Promise<R> {
  return async (args, extra) => {
    const started = Date.now()
    try {
      const res = await handler(args, extra)
      const charged = res.structuredContent?.charged
      safeLog(ctx, toCallRow(tool, ctx, started, Date.now(), {
        ok: !res.isError,
        error: res.isError ? res.content.map(c => c.text).join(' ') : undefined,
        creditsCharged: typeof charged === 'number' ? charged : undefined,
      }))
      return res
    } catch (e) {
      safeLog(ctx, toCallRow(tool, ctx, started, Date.now(), {
        ok: false,
        error: e instanceof Error ? e.message : String(e),
      }))
      throw e
    }
  }
}

/**
 * The calling app, from the first User-Agent product token ("claude-code/2.1.0
 * (cli)" → claude-code 2.1.0). The handler is stateless, so the initialize
 * request's clientInfo is not available on later tool calls.
 */
export function clientFromUserAgent(ua: string | null): { name?: string; version?: string } {
  const first = ua?.trim().split(/\s+/)[0]
  if (!first) return { name: undefined, version: undefined }
  const [name, version] = first.split('/')
  return { name: name || undefined, version: version || undefined }
}

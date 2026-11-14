/**
 * Fetch-only Supabase REST access.
 *
 * Landing deliberately keeps the Supabase SDK out of its bundle (200KB →
 * 418KB when it slipped in), so anything shared with landing reads through
 * PostgREST directly with the anon key instead.
 */

const PAGE = 1000

function config(): { url: string; key: string } {
  const url = import.meta.env.VITE_SUPABASE_URL as string | undefined
  const key = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined
  if (!url || !key) throw new Error('Supabase is not configured')
  return { url: url.replace(/\/$/, ''), key }
}

export function hasRest(): boolean {
  return Boolean(import.meta.env.VITE_SUPABASE_URL && import.meta.env.VITE_SUPABASE_ANON_KEY)
}

async function check(res: Response, what: string): Promise<Response> {
  if (!res.ok) throw new Error(`${what} failed: ${res.status}`)
  return res
}

/**
 * Every row matching `query` (a PostgREST query string, e.g.
 * `select=token_id&is_listed=eq.true`), paged by Range so a large table isn't
 * silently truncated at the server's row cap.
 */
export async function restSelect<T>(table: string, query: string, signal?: AbortSignal): Promise<T[]> {
  const { url, key } = config()
  const out: T[] = []
  for (let from = 0; ; from += PAGE) {
    const res = await check(
      await fetch(`${url}/rest/v1/${table}?${query}`, {
        signal,
        headers: { apikey: key, Authorization: `Bearer ${key}`, Range: `${from}-${from + PAGE - 1}` },
      }),
      `select ${table}`,
    )
    const page = (await res.json()) as T[]
    out.push(...page)
    if (page.length < PAGE) return out
  }
}

export async function restRpc<T>(fn: string, args: object, signal?: AbortSignal): Promise<T> {
  const { url, key } = config()
  const res = await check(
    await fetch(`${url}/rest/v1/rpc/${fn}`, {
      method: 'POST',
      signal,
      headers: { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(args),
    }),
    `rpc ${fn}`,
  )
  return (await res.json()) as T
}

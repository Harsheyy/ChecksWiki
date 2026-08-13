/**
 * One fetch, retried once on a cold backend.
 *
 * Both of this page's requests came back 503 on the first hit of an idle
 * Supabase project and 200 immediately after — the pooler waking up. In dev
 * StrictMode hides it, because the second mount re-requests and succeeds; in
 * production there is only one attempt, so a single cold 503 is the difference
 * between the page showing live data and silently showing none.
 *
 * Only 5xx and network failures are retried. A 4xx is a real answer — a bad
 * key, a missing grant — and asking again would just be a second way to fail.
 */
const RETRY_DELAY_MS = 600

export async function fetchSnapshot(
  url: string,
  init: RequestInit,
  signal: AbortSignal,
): Promise<Response | null> {
  for (let attempt = 0; attempt < 2; attempt++) {
    if (attempt > 0) {
      await new Promise(resolve => setTimeout(resolve, RETRY_DELAY_MS))
      if (signal.aborted) return null
    }

    try {
      const res = await fetch(url, { ...init, signal })
      if (res.ok) return res
      if (res.status < 500) return null
    } catch {
      /* Aborted, offline, or DNS — an abort must not sit through the delay and
       * try again, so it bails here rather than falling to the next attempt. */
      if (signal.aborted) return null
    }
  }

  return null
}

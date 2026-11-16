/**
 * Shared-secret check for functions that pg_cron calls.
 *
 * These are deployed with JWT verification off, because pg_net cannot sign a
 * JWT, so without this they are open to anyone who knows the URL. The cron job
 * sends `x-cron-secret` from Vault (see migration 025) and the function
 * compares it against its own CRON_SECRET.
 */

function timingSafeEqual(a: string, b: string): boolean {
  const enc = new TextEncoder()
  const ab = enc.encode(a)
  const bb = enc.encode(b)
  if (ab.length !== bb.length) return false
  let diff = 0
  for (let i = 0; i < ab.length; i++) diff |= ab[i] ^ bb[i]
  return diff === 0
}

/** True when the request carries the cron secret. False if none is configured. */
export function hasCronSecret(req: Request): boolean {
  const secret = Deno.env.get('CRON_SECRET')
  if (!secret) return false
  return timingSafeEqual(req.headers.get('x-cron-secret') ?? '', secret)
}

/**
 * A response to return when the caller is not the cron job, or null when it is.
 * Fails closed: an unset CRON_SECRET rejects everything rather than admitting
 * everything.
 */
export function rejectUnlessCron(req: Request): Response | null {
  if (!Deno.env.get('CRON_SECRET')) {
    console.error('CRON_SECRET not set — rejecting request')
    return new Response('CRON_SECRET not configured', { status: 500 })
  }
  if (!hasCronSecret(req)) return new Response('Unauthorized', { status: 401 })
  return null
}

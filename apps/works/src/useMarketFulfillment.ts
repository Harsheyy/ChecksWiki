// apps/works/src/useMarketFulfillment.ts
//
// Fetches ready-to-send Seaport calldata for a 4-token recipe from the
// market-fulfillment edge function.
//
// This cannot happen in the browser directly: OpenSea's API key must stay
// server-side, and the response needs ABI-encoding against the Seaport ABI
// before it is usable as the contract's `bytes[]`. Both happen in the edge
// function; this hook only calls it.
//
// Deliberately fetched at mint time rather than at browse time. The hourly
// price sync is fine for deciding what to show, but a fill needs the live
// order — listings sell and get cancelled, and a stale payload just burns the
// user's gas on a revert.
import { useCallback, useEffect, useState } from 'react'
import { supabase } from '@checks-wiki/shared'

export interface MarketFulfillment {
  fetching: boolean
  /** Human-readable; already mapped from the function's error codes. */
  error: string
  /** Token ids that are no longer listed, when that is why it failed. */
  unlistedIds?: string[]
  seaport?: `0x${string}`
  calls?: `0x${string}`[]
  values?: bigint[]
  tokenCostWei?: bigint
  retry: () => void
}

interface FulfillmentResponse {
  seaport: `0x${string}`
  calls: `0x${string}`[]
  values: string[]
  tokenCostWei: string
  tokenIds: string[]
}

function messageFor(code: string, ids?: string[]): string {
  switch (code) {
    case 'not_listed':
      return ids?.length
        ? `No longer listed: ${ids.map(id => `#${id}`).join(', ')}`
        : 'One of these checks is no longer listed.'
    case 'minter_address_unset':
      return 'Market minting is not enabled yet.'
    case 'mixed_seaport_versions':
      return 'These listings span different Seaport versions and cannot be filled together.'
    case 'opensea_key_missing':
      return 'Marketplace lookup is misconfigured.'
    default:
      return 'Could not prepare this purchase. Try again.'
  }
}

/** A settled response, tagged with the request it answers. */
type Settled = Omit<MarketFulfillment, 'retry' | 'fetching'> & { requestId: string }

export function useMarketFulfillment(ids: string[], enabled: boolean): MarketFulfillment {
  const [settled, setSettled] = useState<Settled>({ requestId: '', error: '' })
  const [attempt, setAttempt] = useState(0)

  const key = ids.join(',')
  const requestId = `${key}:${attempt}`
  const retry = useCallback(() => setAttempt(a => a + 1), [])

  useEffect(() => {
    // Nothing is written synchronously here — `fetching` is derived below from
    // whether a settled result matches the current request. Setting a loading
    // flag in an effect body causes the cascading render the lint rule warns
    // about, and this avoids needing one at all.
    if (!enabled || !supabase) return

    let cancelled = false

    supabase.functions
      .invoke<FulfillmentResponse>('market-fulfillment', {
        body: { tokenIds: key.split(',').map(Number) },
      })
      .then(async ({ data, error }) => {
        if (cancelled) return

        if (error) {
          // Non-2xx bodies carry our own error codes; the FunctionsHttpError
          // itself only says "non-2xx", which would be useless to a user.
          let code = ''
          let unlistedIds: string[] | undefined
          try {
            const body = await (error as { context?: Response }).context?.json()
            code = body?.error ?? ''
            unlistedIds = body?.tokenIds
          } catch {
            // Body already consumed or not JSON — fall through to the default.
          }
          setSettled({ requestId, error: messageFor(code, unlistedIds), unlistedIds })
          return
        }

        if (!data?.calls?.length) {
          setSettled({ requestId, error: messageFor('') })
          return
        }

        setSettled({
          requestId,
          error: '',
          seaport: data.seaport,
          calls: data.calls,
          values: data.values.map(BigInt),
          tokenCostWei: BigInt(data.tokenCostWei),
        })
      })

    return () => { cancelled = true }
    // `key` is baked into requestId, so it can never change without this
    // effect re-running — listed to satisfy exhaustive-deps.
  }, [requestId, key, enabled])

  // Closed modal reports a clean slate regardless of what the last fetch left
  // behind, so reopening never flashes a stale error or a stale price.
  if (!enabled) return { fetching: false, error: '', retry }
  if (!supabase) return { fetching: false, error: 'Marketplace lookup is unavailable.', retry }

  // In flight until a result tagged with THIS request arrives — so a retry
  // shows the spinner again without any state being written up front.
  if (settled.requestId !== requestId) return { fetching: true, error: '', retry }

  const { seaport, calls, values, tokenCostWei, error, unlistedIds } = settled
  return { fetching: false, error, unlistedIds, seaport, calls, values, tokenCostWei, retry }
}

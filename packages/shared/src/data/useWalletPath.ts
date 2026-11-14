import { useEffect, useState } from 'react'
import { hasRest, restSelect } from '../rest'
import { computeWalletPath, type ListedCheck, type OwnedCheck, type WalletPath } from '../walletPath'

interface ListingRow { token_id: number; checks_count: number; eth_price: number; is_tokenstr: boolean | null }

const LISTINGS_TTL_MS = 5 * 60 * 1000
let listingsCache: { at: number; promise: Promise<ListedCheck[]> } | null = null

/**
 * Every listed, unburned Checks VV token with a price. Ordered by token_id:
 * without an ORDER BY, Postgres gives no stable order across Range pages, so
 * a token could land on two pages or none (see sync-checkmath/index.ts).
 * One fetch is shared by every caller for five minutes.
 */
export function fetchListings(): Promise<ListedCheck[]> {
  if (listingsCache && Date.now() - listingsCache.at < LISTINGS_TTL_MS) return listingsCache.promise
  const promise = restSelect<ListingRow>(
    'all_checks',
    'select=token_id,checks_count,eth_price,is_tokenstr&is_listed=eq.true&is_burned=eq.false&eth_price=not.is.null&order=token_id.asc',
  ).then(rows =>
    rows.map(r => ({
      tokenId: r.token_id,
      checksCount: r.checks_count,
      ethPrice: Number(r.eth_price),
      ...(r.is_tokenstr ? { tokenWorks: true } : {}),
    })),
  )
  promise.catch(() => { listingsCache = null })
  listingsCache = { at: Date.now(), promise }
  return promise
}

export function useListings(): { listings: ListedCheck[] | null; loading: boolean } {
  const [listings, setListings] = useState<ListedCheck[] | null>(null)
  const [loading, setLoading] = useState(hasRest())
  useEffect(() => {
    if (!hasRest()) return
    let cancelled = false
    fetchListings()
      .then(l => { if (!cancelled) setListings(l) })
      .catch(() => {})
      .finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
  }, [])
  return { listings, loading }
}

/** Unburned Checks VV tokens owned by an address (all_checks.owner, case-insensitive). */
export async function fetchOwned(address: string): Promise<OwnedCheck[]> {
  const rows = await restSelect<{ token_id: number; checks_count: number }>(
    'all_checks',
    `select=token_id,checks_count&owner=ilike.${encodeURIComponent(address)}&is_burned=eq.false&order=token_id.asc`,
  )
  return rows.map(r => ({ tokenId: r.token_id, checksCount: r.checks_count }))
}

export function useWalletPath(address: string | null | undefined): {
  path: WalletPath | null
  loading: boolean
  error: string | null
} {
  const [state, setState] = useState<{ key: string | null; path: WalletPath | null; error: string | null }>({
    key: null,
    path: null,
    error: null,
  })

  useEffect(() => {
    if (!address || !hasRest()) return
    let cancelled = false
    Promise.all([fetchOwned(address), fetchListings()])
      .then(([owned, listings]) => {
        if (!cancelled) setState({ key: address, path: computeWalletPath(owned, listings), error: null })
      })
      .catch(e => {
        if (!cancelled) setState({ key: address, path: null, error: e instanceof Error ? e.message : String(e) })
      })
    return () => { cancelled = true }
  }, [address])

  if (!address) return { path: null, loading: false, error: null }
  const fresh = state.key === address
  return { path: fresh ? state.path : null, loading: !fresh, error: fresh ? state.error : null }
}

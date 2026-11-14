import { supabase, hasSupabase } from '@checks-wiki/shared'
import type { StoreState } from './store'
import { decodeBigInts, encodeBigInts } from '@checks-wiki/shared/accelerator/codec'

/**
 * Optional shared persistence for the mock.
 *
 * The store is in-memory, which loses everything on refresh and gives two
 * reviewers two different pools. With VITE_ACCELERATOR_DB=1 the store mirrors
 * itself into one row of `accelerator_mock_state`, so the pool survives a
 * reload and can be looked at by more than one person — which is what makes a
 * 72-hour lifecycle reviewable before the contract exists.
 *
 * Off by default. Without the flag the app behaves exactly as before, so
 * nothing here can break the mock for someone who has no Supabase env.
 */

const TABLE = 'accelerator_mock_state'
const ROW_ID = 1

/** Only the parts worth sharing. `account` is per-browser: your wallet is not mine. */
type Persisted = Omit<StoreState, 'account'>

export function isDbEnabled(): boolean {
  return import.meta.env.VITE_ACCELERATOR_DB === '1' && hasSupabase()
}

export function encode(state: Persisted): unknown {
  return encodeBigInts(state)
}

export function decode(raw: unknown): Persisted {
  return decodeBigInts<Persisted>(raw)
}

export async function loadState(): Promise<Persisted | null> {
  if (!isDbEnabled() || !supabase) return null
  const { data, error } = await supabase
    .from(TABLE)
    .select('state')
    .eq('id', ROW_ID)
    .maybeSingle<{ state: unknown }>()

  // A failed load must not break the app: it falls back to the seeded
  // in-memory state, which is a working mock rather than a blank screen.
  if (error || !data) return null
  try {
    return decode(data.state)
  } catch {
    return null
  }
}

export async function saveState(state: Persisted): Promise<void> {
  if (!isDbEnabled() || !supabase) return
  await supabase
    .from(TABLE)
    .upsert({ id: ROW_ID, state: encode(state), updated_at: new Date().toISOString() })
}

export async function clearState(): Promise<void> {
  if (!isDbEnabled() || !supabase) return
  await supabase.from(TABLE).delete().eq('id', ROW_ID)
}

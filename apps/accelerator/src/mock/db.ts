import { supabase, hasSupabase } from '@checks-wiki/shared'
import type { StoreState } from './store'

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

/**
 * JSON has no bigint, and every price and balance in this app is one. They are
 * tagged rather than stringified so a revived value cannot be mistaken for a
 * string that merely looks numeric.
 */
interface BigIntTag { __bigint: string }

const isBigIntTag = (v: unknown): v is BigIntTag =>
  typeof v === 'object' && v !== null && typeof (v as BigIntTag).__bigint === 'string'

export function encode(state: Persisted): unknown {
  return JSON.parse(
    JSON.stringify(state, (_key, value) =>
      typeof value === 'bigint' ? { __bigint: value.toString() } : value,
    ),
  )
}

export function decode(raw: unknown): Persisted {
  const walk = (value: unknown): unknown => {
    if (isBigIntTag(value)) return BigInt(value.__bigint)
    if (Array.isArray(value)) return value.map(walk)
    if (typeof value === 'object' && value !== null) {
      return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, walk(v)]))
    }
    return value
  }
  return walk(raw) as Persisted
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

/**
 * JSON has no bigint, and every price and balance in the accelerator is one.
 * They are tagged rather than stringified so a revived value cannot be
 * mistaken for a string that merely looks numeric. Shared so the homepage can
 * read the same accelerator_mock_state row blkchk writes.
 */
interface BigIntTag { __bigint: string }

const isBigIntTag = (v: unknown): v is BigIntTag =>
  typeof v === 'object' && v !== null && typeof (v as BigIntTag).__bigint === 'string'

export function encodeBigInts(state: unknown): unknown {
  return JSON.parse(
    JSON.stringify(state, (_key, value) =>
      typeof value === 'bigint' ? { __bigint: value.toString() } : value,
    ),
  )
}

export function decodeBigInts<T>(raw: unknown): T {
  const walk = (value: unknown): unknown => {
    if (isBigIntTag(value)) return BigInt(value.__bigint)
    if (Array.isArray(value)) return value.map(walk)
    if (typeof value === 'object' && value !== null) {
      return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, walk(v)]))
    }
    return value
  }
  return walk(raw) as T
}

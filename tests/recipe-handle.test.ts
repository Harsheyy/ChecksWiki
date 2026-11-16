import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { importHandleKeys, isHandleShaped, openHandle, sealRecipe, type RecipeIds } from '../supabase/functions/_shared/recipeHandle'

const SECRET = 'test-secret-test-secret-test-secret-0123'

describe('recipe handles', () => {
  it('round-trips a recipe', async () => {
    const keys = await importHandleKeys(SECRET)
    const ids: RecipeIds = [5632, 91, 14007, 3]
    const handle = await sealRecipe(keys, ids)
    expect(isHandleShaped(handle)).toBe(true)
    expect(await openHandle(keys, handle)).toEqual(ids)
  })

  // Likes are matched on the handle, so this is load-bearing, not incidental.
  it('gives the same recipe the same handle every time', async () => {
    const keys = await importHandleKeys(SECRET)
    expect(await sealRecipe(keys, [1, 2, 3, 4])).toBe(await sealRecipe(keys, [1, 2, 3, 4]))
  })

  it('treats order as part of the recipe', async () => {
    const keys = await importHandleKeys(SECRET)
    expect(await sealRecipe(keys, [1, 2, 3, 4])).not.toBe(await sealRecipe(keys, [2, 1, 3, 4]))
  })

  it('does not leak shared tokens between neighbouring recipes', async () => {
    const keys = await importHandleKeys(SECRET)
    const a = await sealRecipe(keys, [100, 200, 300, 400])
    const b = await sealRecipe(keys, [100, 200, 300, 401])
    // Three of four ids match; a handle that encoded them positionally would
    // share most of its characters.
    let same = 0
    for (let i = 0; i < a.length; i++) if (a[i] === b[i]) same++
    expect(same).toBeLessThan(12)
  })

  it('rejects a handle it did not make', async () => {
    const keys = await importHandleKeys(SECRET)
    const other = await importHandleKeys(SECRET.replace('0123', '9999'))
    const handle = await sealRecipe(other, [1, 2, 3, 4])
    expect(await openHandle(keys, handle)).toBeNull()
  })

  it('rejects a tampered handle rather than decoding it to other tokens', async () => {
    const keys = await importHandleKeys(SECRET)
    const handle = await sealRecipe(keys, [1, 2, 3, 4])
    for (const i of [0, 10, 21, 30, 42]) {
      const swapped = handle.slice(0, i) + (handle[i] === 'A' ? 'B' : 'A') + handle.slice(i + 1)
      expect(await openHandle(keys, swapped)).toBeNull()
    }
  })

  it('rejects anything that is not a handle', async () => {
    const keys = await importHandleKeys(SECRET)
    for (const junk of ['', 'abc', '1-2-3-4', null, 42, 'x'.repeat(43) + '!', '*'.repeat(43)]) {
      expect(await openHandle(keys, junk)).toBeNull()
    }
  })

  it('refuses a short secret', async () => {
    await expect(importHandleKeys('too-short')).rejects.toThrow()
  })
})

// The edge functions cannot import from packages/, so they carry a copy of the
// art engine. It is only safe as long as it IS a copy.
describe('edge function art engine', () => {
  it('is byte-identical to packages/shared/src/checksArt.ts', () => {
    const read = (p: string) => readFileSync(new URL(p, import.meta.url), 'utf8')
    expect(read('../supabase/functions/_shared/checksArt.ts')).toBe(read('../packages/shared/src/checksArt.ts'))
  })
})

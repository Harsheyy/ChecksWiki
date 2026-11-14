import { describe, expect, it } from 'vitest'
import { stripContent } from '../apps/landing/src/stripContent'

const path = { ownedUnits: 6, singlesOwned: 0, composableSingles: 0, remainderUnits: 6, gapUnits: 58, cheapest: { totalCost: 5.1, items: [] } }

describe('stripContent', () => {
  it('shows the credits CTA and still the gap line at 0 credits', () => {
    const c = stripContent(0, path)
    expect(c.cta).toBe(true)
    expect(c.pathLine).toMatch(/58 units/)
  })
  it('shows just the gap line when credits > 0', () => {
    expect(stripContent(3, path)).toMatchObject({ cta: false, pathLine: expect.stringMatching(/58 units/) })
  })
})

import { describe, expect, it } from 'vitest'
import { beamTilt, sweepCost } from '../apps/checkmath/src/calcMath'

describe('beamTilt', () => {
  it('tips toward the cheaper side (negative = buy side down)', () => {
    expect(beamTilt(6.88, 9.08)).toBeLessThan(0)
    expect(beamTilt(9.08, 6.88)).toBeGreaterThan(0)
  })
  it('is level when equal', () => {
    expect(beamTilt(5, 5)).toBe(0)
  })
  it('scales with the relative gap: 30° × gap / max', () => {
    expect(beamTilt(9, 10)).toBeCloseTo(-3)
  })
  it('clamps at ±12°', () => {
    expect(beamTilt(1, 70)).toBe(-12)
    expect(beamTilt(70, 1)).toBe(12)
  })
  it('is level when either side is missing', () => {
    expect(beamTilt(null, 3)).toBe(0)
  })
})

describe('sweepCost', () => {
  it('sums the cheapest n regardless of input order', () => {
    expect(sweepCost([3, 1, 2], 2)).toEqual({ cost: 3, count: 2 })
  })
  it('caps the count at what is listed', () => {
    expect(sweepCost([1, 2], 5)).toEqual({ cost: 3, count: 2 })
  })
  it('null cost when nothing is listed', () => {
    expect(sweepCost([], 3)).toEqual({ cost: null, count: 0 })
  })
})

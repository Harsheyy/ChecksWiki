import { describe, expect, it } from 'vitest'
import { sweepCost } from '../apps/checkmath/src/calcMath'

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

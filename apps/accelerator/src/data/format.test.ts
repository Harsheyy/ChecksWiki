import { describe, it, expect } from 'vitest'
import { formatEth, formatUnits, formatAddress, formatCountdown, formatBps } from './format'

describe('formatEth', () => {
  it('renders three decimals by default', () => {
    expect(formatEth(7_680_000_000_000_000_000n)).toBe('7.680')
  })
  it('truncates rather than rounds, so a display never overstates a balance', () => {
    expect(formatEth(7_689_999_999_999_999_999n)).toBe('7.689')
  })
  it('honours a requested precision', () => {
    expect(formatEth(76_800_000_000_000_000n, 4)).toBe('0.0768')
  })
  it('renders zero', () => {
    expect(formatEth(0n)).toBe('0.000')
  })

  // No balance should ever be negative; if one is, the display must say so
  // legibly rather than leaking the minus sign into the fraction.
  it('renders a negative whole value with a leading sign', () => {
    expect(formatEth(-7_680_000_000_000_000_000n)).toBe('-7.680')
  })

  it('renders a negative sub-unit value without misplacing the sign', () => {
    expect(formatEth(-781_250_000_000_000n, 8)).toBe('-0.00078125')
  })

  it('truncates negatives toward zero, like the positive path', () => {
    expect(formatEth(-7_689_999_999_999_999_999n)).toBe('-7.689')
  })
})

describe('formatUnits', () => {
  it('renders $BLKCHK at eight decimals', () => {
    expect(formatUnits(15_625_000_000_000_000n)).toBe('0.01562500')
  })
  it('renders a small holder share', () => {
    expect(formatUnits(1_406_250_000_000_000n)).toBe('0.00140625')
  })
  // The exact regression: a negative headroom used to print "0.0-781250".
  it('renders negative headroom as a signed number, not a garbled one', () => {
    const s = formatUnits(-7_812_500_000_000_000n)
    expect(s).toBe('-0.00781250')
    expect(s.indexOf('-')).toBe(0)
  })
})

describe('formatAddress', () => {
  it('truncates a hex address', () => {
    expect(formatAddress('0x5efdb6d8c798c2c2bea5b1961982a5944f92a5c1', null))
      .toBe('0x5efd…a5c1')
  })
  it('prefers an ENS name when present', () => {
    expect(formatAddress('0x5efdb6d8c798c2c2bea5b1961982a5944f92a5c1', 'vv.eth')).toBe('vv.eth')
  })
})

describe('formatCountdown', () => {
  it('renders days, hours and minutes', () => {
    expect(formatCountdown(2 * 86_400 + 4 * 3600 + 11 * 60)).toBe('2d 04:11')
  })
  it('drops the day segment under 24 hours', () => {
    expect(formatCountdown(4 * 3600 + 11 * 60)).toBe('04:11')
  })
  it('reports a passed deadline', () => {
    expect(formatCountdown(-1)).toBe('closed')
  })
})

describe('formatBps', () => {
  it('renders basis points as a percentage', () => {
    expect(formatBps(1000)).toBe('10%')
    expect(formatBps(250)).toBe('2.5%')
    expect(formatBps(300)).toBe('3%')
  })
})

import { describe, it, expect, beforeEach } from 'vitest'
import { store } from './store'
import { ticketPriceWei, claimableEthWei } from '../data/math'
import { SINGLE_CHECK_UNITS } from '../data/constants'

const ALICE = '0x00000000000000000000000000000000000a11ce'

function livePool() {
  const s = store.getSnapshot()
  return s.pools.find(p => p.state === 'Open' || p.state === 'Filled')!
}

describe('mock store', () => {
  beforeEach(() => {
    store.reset()
    store.setAccount(ALICE)
  })

  it('seeds exactly one live pool and a history behind it', () => {
    const s = store.getSnapshot()
    const live = s.pools.filter(p => p.state === 'Open' || p.state === 'Filled')
    expect(live).toHaveLength(1)
    expect(s.pools.length).toBeGreaterThan(1)
  })

  it('notifies subscribers with a fresh snapshot on mutation', () => {
    const before = store.getSnapshot()
    let calls = 0
    const unsub = store.subscribe(() => { calls++ })
    store.buyTickets(livePool().id, 1)
    unsub()
    expect(calls).toBe(1)
    expect(store.getSnapshot()).not.toBe(before)
  })

  it('records tickets against the connected account', () => {
    const id = livePool().id
    store.setFillLevel(id, 0)
    store.buyTickets(id, 5)
    const p = store.getSnapshot().pools.find(x => x.id === id)!
    expect(p.ticketsSold).toBe(5)
    expect(p.holders.find(h => h.address === ALICE)!.tickets).toBe(5)
  })

  it('accumulates repeat buys into one holder row', () => {
    const id = livePool().id
    store.setFillLevel(id, 0)
    store.buyTickets(id, 5)
    store.buyTickets(id, 3)
    const p = store.getSnapshot().pools.find(x => x.id === id)!
    expect(p.holders.filter(h => h.address === ALICE)).toHaveLength(1)
    expect(p.holders.find(h => h.address === ALICE)!.tickets).toBe(8)
  })

  it('flips to Filled on the hundredth ticket', () => {
    const id = livePool().id
    store.setFillLevel(id, 99)
    store.buyTickets(id, 1)
    expect(store.getSnapshot().pools.find(x => x.id === id)!.state).toBe('Filled')
  })

  it('refuses to oversubscribe', () => {
    const id = livePool().id
    store.setFillLevel(id, 99)
    expect(() => store.buyTickets(id, 2)).toThrow(/sold out/i)
  })

  it('refuses to sell into a filled pool', () => {
    const id = livePool().id
    store.setFillLevel(id, 100)
    expect(() => store.buyTickets(id, 1)).toThrow(/not open/i)
  })

  it('execute distributes and records spend, fee and mint', () => {
    const id = livePool().id
    store.setFillLevel(id, 100)
    store.execute(id)
    const p = store.getSnapshot().pools.find(x => x.id === id)!
    expect(p.state).toBe('Distributed')
    expect(p.blkchkMinted).toBe(SINGLE_CHECK_UNITS)
    expect(p.ethSpentWei).toBeGreaterThan(0n)
    expect(p.ethSpentWei + p.feePaidWei).toBeLessThanOrEqual(p.maxCostWei)
  })

  it('opens the next pool only after the live one distributes', () => {
    const id = livePool().id
    const countBefore = store.getSnapshot().pools.length
    store.setFillLevel(id, 100)
    store.execute(id)
    expect(store.getSnapshot().pools.length).toBe(countBefore + 1)
    expect(livePool().id).toBe(id + 1)
  })

  it('refuses to create a pool while one is live', () => {
    expect(() => store.createPool()).toThrow(/already live/i)
  })

  it('expire moves an open pool past its sale deadline to Refunding', () => {
    const id = livePool().id
    store.setFillLevel(id, 40)
    store.advanceClock(livePool().saleDeadline + 1 - store.getSnapshot().nowSeconds)
    store.expire(id)
    const p = store.getSnapshot().pools.find(x => x.id === id)!
    expect(p.state).toBe('Refunding')
    expect(p.refundReason).toBe('sale-deadline')
  })

  it('expire moves a filled pool past its execute deadline to Refunding', () => {
    const id = livePool().id
    store.setFillLevel(id, 100)
    store.advanceClock(livePool().executeDeadline + 1 - store.getSnapshot().nowSeconds)
    store.expire(id)
    expect(store.getSnapshot().pools.find(x => x.id === id)!.refundReason)
      .toBe('execute-deadline')
  })

  it('refuses to expire before a deadline', () => {
    expect(() => store.expire(livePool().id)).toThrow(/deadline/i)
  })

  it('claim marks the holder claimed and cannot repeat', () => {
    const id = livePool().id
    store.setFillLevel(id, 0)
    store.buyTickets(id, 10)
    store.setFillLevel(id, 100)
    store.execute(id)
    store.claim(id)
    const p = store.getSnapshot().pools.find(x => x.id === id)!
    expect(p.claimedBy).toContain(ALICE)
    expect(() => store.claim(id)).toThrow(/already claimed/i)
  })

  it('claim on a refunding pool returns the full ticket price', () => {
    const id = livePool().id
    store.setFillLevel(id, 0)
    store.buyTickets(id, 10)
    const p0 = store.getSnapshot().pools.find(x => x.id === id)!
    store.advanceClock(p0.saleDeadline + 1 - store.getSnapshot().nowSeconds)
    store.expire(id)
    const p1 = store.getSnapshot().pools.find(x => x.id === id)!
    expect(claimableEthWei(p1, 10)).toBe(ticketPriceWei(p1) * 10n)
  })

  it('setPoolState reaches every state in one call', () => {
    const id = livePool().id
    for (const s of ['Open', 'Filled', 'Distributed', 'Refunding'] as const) {
      store.reset()
      store.setAccount(ALICE)
      store.setPoolState(livePool().id, s)
      const found = store.getSnapshot().pools.find(x => x.id === id)!
      expect(found.state).toBe(s)
    }
  })

  it('setRoute swaps the plan and re-derives the ceiling', () => {
    const id = livePool().id
    store.setRoute(id, 'BuySingle')
    const single = store.getSnapshot().pools.find(x => x.id === id)!
    expect(single.plan.route).toBe('BuySingle')
    expect(single.plan.bufferBps).toBe(300)
    expect(single.maxCostWei % 100n).toBe(0n)

    store.setRoute(id, 'CompositeLadder')
    const composite = store.getSnapshot().pools.find(x => x.id === id)!
    expect(composite.plan.bufferBps).toBe(1000)
    expect(composite.maxCostWei).toBeGreaterThan(single.maxCostWei)
  })

  it('setPoolState clears settlement fields when jumping Distributed -> Open without a reset', () => {
    const id = livePool().id
    store.setPoolState(id, 'Distributed')
    const distributed = store.getSnapshot().pools.find(x => x.id === id)!
    expect(distributed.ethSpentWei).toBeGreaterThan(0n)
    expect(distributed.blkchkMinted).toBe(SINGLE_CHECK_UNITS)

    store.setPoolState(id, 'Open')
    const reopened = store.getSnapshot().pools.find(x => x.id === id)!
    expect(reopened.ethSpentWei).toBe(0n)
    expect(reopened.feePaidWei).toBe(0n)
    expect(reopened.blkchkMinted).toBe(0n)
    expect(reopened.acquiredTokenIds).toEqual([])
    expect(reopened.claimedBy).toEqual([])
    expect(reopened.closedAt).toBeNull()
  })

  it('setPoolState clears settlement fields when jumping Distributed -> Refunding without a reset', () => {
    const id = livePool().id
    store.setPoolState(id, 'Distributed')
    store.setPoolState(id, 'Refunding')
    const refunding = store.getSnapshot().pools.find(x => x.id === id)!
    expect(refunding.state).toBe('Refunding')
    expect(refunding.ethSpentWei).toBe(0n)
    expect(refunding.feePaidWei).toBe(0n)
    expect(refunding.blkchkMinted).toBe(0n)
    expect(refunding.acquiredTokenIds).toEqual([])
    expect(refunding.claimedBy).toEqual([])
    expect(refunding.closedAt).not.toBeNull()
  })

  it('setSupplyExhausted leaves no headroom for another pool', () => {
    store.setSupplyExhausted(true)
    const s = store.getSnapshot()
    expect(s.totalSupplyWei).toBeGreaterThan(1_000_000_000_000_000_000n - SINGLE_CHECK_UNITS)
  })

  it('setFillLevel to zero leaves no holder rows, even when the connected account already holds tickets', () => {
    const id = livePool().id
    store.setFillLevel(id, 0)
    store.buyTickets(id, 9)
    expect(store.getSnapshot().pools.find(x => x.id === id)!.holders
      .find(h => h.address === ALICE)!.tickets).toBe(9)

    store.setFillLevel(id, 0)
    const p = store.getSnapshot().pools.find(x => x.id === id)!
    expect(p.holders).toEqual([])
    expect(p.ticketsSold).toBe(0)
  })

  it('reset restores the seed', () => {
    const id = livePool().id
    store.setFillLevel(id, 100)
    store.reset()
    expect(livePool().ticketsSold).toBeLessThan(100)
  })
})

import { beforeEach, describe, expect, it } from 'vitest'
import { store } from './store'
import { cheapestPlan } from '../data/market'
import { claimableEthWei, claimableUnits, minDepositWei, requiredWei } from '../data/math'
import { WINDOW_SECONDS } from '../data/constants'

const ETH = 10n ** 18n
const ACCOUNT = '0x0ad9c3f57e4c0297040def86acb22ba9a2da38a1'

const snap = () => store.getSnapshot()
const current = () => snap().pools.find(p => p.state === 'Inactive' || p.state === 'Active')!
const plan = () => cheapestPlan(snap().market)!
const target = () => requiredWei(plan())

// The seed now opens on a part-funded live pool, because that is the state
// the app spends its life in and an empty one makes the page look dead. These
// tests are about the lifecycle from the start, so they clear it rather than
// depending on whatever shape the seed happens to have.
beforeEach(() => {
  store.reset()
  store.setPoolState(current().id, 'Inactive')
})

describe('activation', () => {
  it('starts Inactive with no clock running', () => {
    expect(current().state).toBe('Inactive')
    expect(current().activatedAt).toBeNull()
  })

  it('activates on the first deposit and starts the window', () => {
    const id = current().id
    store.deposit(id, ETH)

    const p = current()
    expect(p.state).toBe('Active')
    expect(p.activatedAt).toBe(snap().nowSeconds)
    expect(p.totalDepositedWei).toBe(ETH)
  })

  it('does not move the deadline on later deposits', () => {
    const id = current().id
    store.deposit(id, ETH)
    const activatedAt = current().activatedAt

    store.advanceClock(3600)
    store.deposit(id, ETH)

    expect(current().activatedAt).toBe(activatedAt)
  })
})

describe('the minimum deposit', () => {
  it('rejects a first deposit below the floor', () => {
    const id = current().id
    expect(() => store.deposit(id, minDepositWei() - 1n)).toThrow(/minimum/i)
  })

  it('accepts a top-up of any size from an existing holder', () => {
    const id = current().id
    store.deposit(id, minDepositWei())
    // The floor stops dust positions, not dust additions.
    expect(() => store.deposit(id, 1n)).not.toThrow()
    expect(current().holders).toHaveLength(1)
  })

  it('does not invalidate a position when the target rises', () => {
    const id = current().id
    store.deposit(id, minDepositWei())
    const before = current().holders[0].depositedWei
    const targetBefore = requiredWei(plan())

    store.nudgePrices(50) // every listing 50% dearer

    // The target moves. The floor does not — it is immutable in the contract,
    // so a deposit that cleared it cannot stop clearing it.
    expect(requiredWei(plan())).toBeGreaterThan(targetBefore)
    expect(minDepositWei()).toBe(50_000_000_000_000_000n)

    // Still a holder, and still able to add below the new minimum.
    expect(current().holders[0].depositedWei).toBe(before)
    expect(() => store.deposit(id, 1n)).not.toThrow()
  })
})

describe('the window', () => {
  it('refuses deposits once it closes', () => {
    const id = current().id
    store.deposit(id, ETH)
    store.advanceClock(WINDOW_SECONDS + 1)
    expect(() => store.deposit(id, ETH)).toThrow(/window/i)
  })

  it('refuses to expire early, then refunds in full', () => {
    const id = current().id
    store.deposit(id, ETH)
    expect(() => store.expire(id)).toThrow(/has not closed/i)

    store.advanceClock(WINDOW_SECONDS + 1)
    store.expire(id)

    const p = snap().pools.find(x => x.id === id)!
    expect(p.state).toBe('Refunding')
    expect(p.refundReason).toBe('window-expired')
    // No fee is ever charged in ETH.
    expect(claimableEthWei(p, ETH)).toBe(ETH)
    expect(claimableUnits(p, ETH)).toBe(0n)
  })

  it('opens a fresh Inactive pool when one closes', () => {
    const id = current().id
    store.deposit(id, ETH)
    store.advanceClock(WINDOW_SECONDS + 1)
    store.expire(id)

    const next = current()
    expect(next.id).toBeGreaterThan(id)
    expect(next.state).toBe('Inactive')
    expect(next.totalDepositedWei).toBe(0n)
  })
})

describe('execution', () => {
  it('sweeps automatically once the deposit crosses the target', () => {
    const id = current().id
    store.deposit(id, target())

    const p = snap().pools.find(x => x.id === id)!
    expect(p.state).toBe('Distributed')
    expect(p.executedPlan).not.toBeNull()
    expect(p.finalTokenId).toBe(Math.min(...p.acquiredTokenIds))
    expect(p.blkchkMinted).toBeGreaterThan(0n)
    expect(p.feeUnits).toBeGreaterThanOrEqual(p.blkchkMinted / 100n)
  })

  it('does not sweep while the pool is short', () => {
    const id = current().id
    store.deposit(id, target() / 2n)
    expect(current().state).toBe('Active')
    expect(snap().blockedPoolId).toBeNull()
  })

  it('takes the bought listings off the market', () => {
    const id = current().id
    store.deposit(id, target())
    const p = snap().pools.find(x => x.id === id)!
    for (const tokenId of p.acquiredTokenIds) {
      expect(snap().market.listings.find(l => l.tokenId === tokenId)!.available).toBe(false)
    }
  })

  it('defers rather than failing when a listing is taken', () => {
    const id = current().id
    // Overfund, so losing one listing cannot drop the pool below its target —
    // otherwise this would test "short" rather than "blocked".
    store.setFundingBps(id, 12_000)
    expect(snap().quotedPlan).not.toBeNull()

    store.deferSweep(id)

    // Deferred, not failed: still Active, still funded, and flagged so the UI
    // can say why the sweep has not run.
    expect(current().state).toBe('Active')
    expect(snap().blockedPoolId).toBe(id)
    expect(snap().quotedPlan).toBeNull()
  })

  it('re-quotes around a sniped listing instead of blocking on its own', () => {
    const id = current().id
    store.setFundingBps(id, 12_000)

    store.snipeCheapestListing()

    // The stale quote is not an incident: a funded pool prices what is left and
    // sweeps. Only deferSweep shows the deferred state, and only when asked.
    expect(snap().blockedPoolId).toBeNull()
    expect(snap().pools.find(p => p.id === id)!.state).toBe('Distributed')
  })

  it('clears the block once it re-quotes', () => {
    const id = current().id
    store.setFundingBps(id, 12_000)
    store.deferSweep(id)
    expect(snap().blockedPoolId).toBe(id)

    // Resuming prices the market as it is now and sweeps.
    store.resumeSweep(id)
    expect(snap().blockedPoolId).toBeNull()
    expect(snap().pools.find(p => p.id === id)!.state).toBe('Distributed')
  })
})

describe('funding can regress', () => {
  it('goes from funded back to short when the quote rises', () => {
    const id = current().id
    store.setFundingBps(id, 10_000)
    const raised = current().totalDepositedWei
    expect(raised).toBeGreaterThanOrEqual(target())

    store.nudgePrices(20)

    // Same deposits, dearer market: the pool is short again without having
    // changed state. This is the transition the design hinges on.
    expect(current().totalDepositedWei).toBe(raised)
    expect(raised < target()).toBe(true)
    expect(current().state).toBe('Active')
  })
})

describe('claims', () => {
  it('pays once and refuses a second time', () => {
    const id = current().id
    store.deposit(id, target())
    store.claim(id)
    expect(() => store.claim(id)).toThrow(/already claimed/i)
  })

  it('refuses a wallet with no position', () => {
    const id = current().id
    store.deposit(id, target())
    store.setAccount('0xdeadbeef00000000000000000000000000000000')
    expect(() => store.claim(id)).toThrow(/nothing to claim/i)
  })

  it('refuses before the pool closes', () => {
    const id = current().id
    store.deposit(id, target() / 2n)
    expect(() => store.claim(id)).toThrow(/nothing to claim yet/i)
  })
})

describe('wallet', () => {
  it('refuses to deposit while disconnected', () => {
    const id = current().id
    store.disconnect()
    expect(() => store.deposit(id, ETH)).toThrow(/connect a wallet/i)
    store.connect()
    expect(snap().account).toBe(ACCOUNT)
  })
})

describe('dev controls', () => {
  it('funds to an exact share of the target without sweeping', () => {
    const id = current().id
    store.setFundingBps(id, 9_900)
    expect(current().state).toBe('Active')
    expect(current().totalDepositedWei).toBe((target() * 9_900n) / 10_000n)
  })

  it('forces each route by repricing singles', () => {
    store.forceRoute('BuySingle')
    expect(plan().route).toBe('BuySingle')
    expect(plan().bufferBps).toBe(300)

    store.forceRoute('CompositeLadder')
    expect(plan().route).toBe('CompositeLadder')
    expect(plan().bufferBps).toBe(1000)
  })

  it('restores the market after sniping', () => {
    const before = plan().quoteWei
    store.snipeCheapestListing()
    store.restoreMarket()
    expect(plan().quoteWei).toBe(before)
  })
})

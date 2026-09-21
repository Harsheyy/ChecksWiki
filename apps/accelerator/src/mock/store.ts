import { BLKCHK_MAX_SUPPLY, SINGLE_CHECK_UNITS, WINDOW_SECONDS } from '../data/constants'
import { clearState, isDbEnabled, loadState, saveState } from './db'
import { finalTokenId } from '../data/compose'
import { cheapestPlan, planIsFillable, type Listing, type Market } from '../data/market'
import { feeUnitsWithDust, minDepositWei, requiredWei } from '../data/math'
import type { AcquisitionPlan, Pool, PoolState } from '../data/types'
import {
  FILLER_HOLDER,
  SEED_NOW,
  SEED_TOTAL_SUPPLY,
  inactivePool,
  mockColorIndex,
  seedMarket,
  seedPools,
} from './seed'

/** Whether another pool's worth of $BLKCHK can still be minted. */
function hasHeadroom(totalSupplyWei: bigint): boolean {
  return BLKCHK_MAX_SUPPLY - totalSupplyWei >= SINGLE_CHECK_UNITS
}

export interface StoreState {
  pools: Pool[]
  /** The listings every quote is derived from. The dev strip mutates this. */
  market: Market
  /** Mock clock. The window is compared against this, never Date.now(). */
  nowSeconds: number
  /** null = wallet disconnected. */
  account: string | null
  /**
   * Set when an execution attempt found a listing gone or repriced. Cleared on
   * the next successful attempt or re-quote. Live, never persisted as pool
   * state — the pool itself stays Active throughout.
   */
  blockedPoolId: number | null
  /**
   * The plan the pool intends to execute, captured when it first became
   * fundable rather than derived fresh at execution time.
   *
   * This is the difference between the mock and reality, and it matters: a
   * plan is built off-chain against listings that were live when it was built,
   * then submitted. Between those two moments a listing can be sniped. If the
   * mock re-derived the plan in the same instant it verified it, verification
   * could never fail and the `blocked` state would be unreachable — the one
   * state the re-quote path exists to handle.
   */
  quotedPlan: AcquisitionPlan | null
  /**
   * Both real routes from the same checkmath row: buy one outright, or compose
   * one from pieces. Only the cheaper is what the pool would do, but holding
   * both lets the page show either — the comparison is the whole question the
   * accelerator exists to answer.
   */
  routeOptions: { single: AcquisitionPlan | null; ladder: AcquisitionPlan | null }
  /**
   * Whether `market` holds real listings rather than the seeded ones.
   *
   * It decides what a re-quote is allowed to price against. The seeded market
   * is invented tokens with invented ids, and a plan built from those cannot
   * be rendered — the artwork is looked up per token, so the page ends up
   * saying it cannot draw the result. Once live listings have arrived the mock
   * keeps them, including across a reset, so every re-quote stays on real
   * tokens.
   */
  marketIsLive: boolean
  totalSupplyWei: bigint
}

const DEFAULT_ACCOUNT = '0x0ad9c3f57e4c0297040def86acb22ba9a2da38a1'

function initial(): StoreState {
  return {
    pools: seedPools(),
    market: seedMarket(),
    nowSeconds: SEED_NOW,
    account: DEFAULT_ACCOUNT,
    blockedPoolId: null,
    quotedPlan: null,
    routeOptions: { single: null, ladder: null },
    marketIsLive: false,
    totalSupplyWei: SEED_TOTAL_SUPPLY,
  }
}

let state: StoreState = initial()
const listeners = new Set<() => void>()

/**
 * Mirror to Supabase when VITE_ACCELERATOR_DB=1, so the mock survives a reload
 * and two people see the same pool. Debounced because one deposit calls set()
 * several times, and coalescing keeps that to a single write.
 *
 * Fire-and-forget on purpose: persistence is a convenience for reviewing the
 * mock, and a failed write must never stop the interaction it was recording.
 * `account` is excluded — your connected wallet is not shared state.
 */
let saveTimer: ReturnType<typeof setTimeout> | null = null

/** The speed-up countdown, when one is running. */
let clockTimer: ReturnType<typeof setInterval> | null = null

function stopClock() {
  if (clockTimer) clearInterval(clockTimer)
  clockTimer = null
}

function persist() {
  if (!isDbEnabled()) return
  if (saveTimer) clearTimeout(saveTimer)
  saveTimer = setTimeout(() => {
    // Listed explicitly rather than spread-minus-account, so adding a field to
    // StoreState is a decision about whether to share it, not an accident.
    const {
      pools, market, nowSeconds, blockedPoolId, quotedPlan, routeOptions, marketIsLive,
      totalSupplyWei,
    } = state
    void saveState({
      pools, market, nowSeconds, blockedPoolId, quotedPlan, routeOptions, marketIsLive,
      totalSupplyWei,
    })
  }, 300)
}

function set(next: Partial<StoreState>) {
  state = { ...state, ...next }
  listeners.forEach(l => l())
  persist()
}

/**
 * Adopt whatever the shared row holds, once, at startup. Fire-and-forget: the
 * app renders the seeded state immediately and swaps to the shared one when it
 * arrives, rather than blocking first paint on a network call.
 */
export function hydrateFromDb(): void {
  if (!isDbEnabled()) return
  void loadState().then(loaded => {
    if (!loaded) return
    state = { ...state, ...loaded }
    listeners.forEach(l => l())
    // A pool restored in a funded state has nobody about to deposit into it,
    // so nothing would ever trigger its sweep. Execution is permissionless in
    // the contract for the same reason: someone has to be able to push it.
    const current = state.pools.find(p => p.state === 'Active')
    if (current) {
      try { store.attemptExecution(current.id) } catch { /* headroom, etc. */ }
    }
  })
}

/**
 * Replace the seeded market with the live listings table.
 *
 * With real listings the mock's plan IS the plan: the same tokens, prices and
 * tier mix the production optimiser would choose, which is what lets the
 * dashboard show the actual artwork a sweep would buy. Skipped once a pool is
 * funding, because swapping the market under a live pool would restate what
 * depositors were shown.
 */
export function applyLiveMarket(
  listings: Market['listings'],
  { whileActive = false }: { whileActive?: boolean } = {},
): void {
  if (listings.length === 0) return
  // A funding pool keeps the market it was shown, unless the caller says the
  // market is the real one. On chain the target genuinely floats — that is
  // what the rules card means by "the target moves" — and refusing the update
  // there does not protect anyone, it just shows them an hour-old number. In
  // the mock the pool is a demo, and restating it mid-demo is noise.
  const current = state.pools.find(p => p.state === 'Inactive' || p.state === 'Active')
  if (!whileActive && current && current.state === 'Active' && state.quotedPlan !== null) return
  set({ market: { listings, fetchedAt: state.nowSeconds }, marketIsLive: true, quotedPlan: null })
}

/**
 * Adopt the basket sync-checkmath actually computed as the pool's plan.
 *
 * This is the bag that will really be swept, so it is what the page should
 * show — not a local re-derivation that can disagree over a tie or a rounding
 * step. The listings it names are merged into the market so the cards have
 * prices and the pre-sweep verification has something to check against.
 *
 * `whileActive` says whether a funding pool may adopt a newer basket. On
 * chain it must: the quote is a live number and a pool can be fully funded one
 * minute and short the next, which the page has to be able to say. In the mock
 * it must not, or a demo pool restates itself under whoever is looking at it.
 */
export function applyOptimalBasket(
  basket: {
    single: { plan: AcquisitionPlan; listings: Market['listings'] } | null
    ladder: { plan: AcquisitionPlan; listings: Market['listings'] } | null
    cheaper: 'BuySingle' | 'CompositeLadder' | null
  },
  { whileActive = false }: { whileActive?: boolean } = {},
): void {
  const current = state.pools.find(p => p.state === 'Inactive' || p.state === 'Active')
  if (!whileActive && current && current.state === 'Active' && state.quotedPlan !== null) return

  const incoming = [...(basket.single?.listings ?? []), ...(basket.ladder?.listings ?? [])]
  const known = new Set(state.market.listings.map(l => l.tokenId))
  const chosen = basket.cheaper === 'BuySingle' ? basket.single : basket.ladder

  set({
    market: {
      ...state.market,
      listings: [...state.market.listings, ...incoming.filter(l => !known.has(l.tokenId))],
    },
    routeOptions: { single: basket.single?.plan ?? null, ladder: basket.ladder?.plan ?? null },
    marketIsLive: true,
    quotedPlan: chosen?.plan ?? state.quotedPlan,
  })
}

function patch(id: number, fn: (p: Pool) => Pool) {
  set({ pools: state.pools.map(p => (p.id === id ? fn(p) : p)) })
}

function find(id: number): Pool {
  const p = state.pools.find(x => x.id === id)
  if (!p) throw new Error(`No pool ${id}`)
  return p
}

function currentId(): number {
  const p = state.pools.find(x => x.state === 'Inactive' || x.state === 'Active')
  if (!p) throw new Error('No open pool')
  return p.id
}

/**
 * The running max of raised/target, in basis points.
 *
 * Never recomputed from current values: the peak may be in the past, and a
 * pool that hit 89% before the market ran away from it must keep reporting 89
 * rather than whatever it limped to. In production this is the indexer's job
 * (spec 3) for exactly the same reason.
 */
function withPeak(p: Pool, raised: bigint, targetWei: bigint): number {
  if (targetWei === 0n) return p.peakFundingBps
  const now = Number((raised * 10_000n) / targetWei)
  return Math.max(p.peakFundingBps, now)
}

function windowEnds(p: Pool): number {
  return (p.activatedAt ?? 0) + WINDOW_SECONDS
}

/**
 * The plan a fresh pool starts on: production's cheaper basket, not whatever
 * the last pool happened to be showing. Without this a pool that closed while
 * someone was previewing the other route would hand that route to its
 * successor, which nobody chose.
 */
function defaultPlan(): AcquisitionPlan | null {
  const { single, ladder } = state.routeOptions
  if (single && ladder) return single.quoteWei <= ladder.quoteWei ? single : ladder
  return single ?? ladder ?? null
}

/** The pool that replaces one that just closed, so the product continues. */
function succeed(closedId: number): Pool {
  return inactivePool(Math.max(...state.pools.map(p => p.id), closedId) + 1)
}

export const store = {
  getSnapshot: (): StoreState => state,

  subscribe(cb: () => void): () => void {
    listeners.add(cb)
    return () => { listeners.delete(cb) }
  },

  // ── participant actions ───────────────────────────────────────────────────

  /**
   * Contribute ETH. The first deposit activates the pool and starts the
   * 72-hour clock; crossing the funding threshold attempts the sweep.
   *
   * The minimum applies only to a deposit that opens a position — it exists to
   * stop dust positions, not dust additions. Because the target floats, a
   * first-time deposit sized against an older quote can fall below the current
   * minimum and be rejected; that is a real failure mode, not a mock artifact.
   */
  deposit(id: number, weiAmount: bigint) {
    const p = find(id)
    const account = state.account
    if (!account) throw new Error('Connect a wallet first')
    if (p.state !== 'Inactive' && p.state !== 'Active') throw new Error('Pool is not accepting deposits')
    if (weiAmount <= 0n) throw new Error('Deposit must be positive')

    const activatedAt = p.state === 'Inactive' ? state.nowSeconds : p.activatedAt
    if (p.state === 'Active' && state.nowSeconds > windowEnds(p)) {
      throw new Error('The funding window has closed')
    }

    const existing = p.holders.find(h => h.address === account)
    // Only the deposit that OPENS a position has to clear the floor, and the
    // floor no longer depends on the plan: it is a fixed amount in the
    // contract, so there is nothing to price it against.
    if (!existing && weiAmount < minDepositWei()) {
      throw new Error('Below the minimum for a first deposit')
    }

    const holders = existing
      ? p.holders.map(h =>
          h.address === account ? { ...h, depositedWei: h.depositedWei + weiAmount } : h,
        )
      : [...p.holders, { address: account, ens: null, depositedWei: weiAmount }]

    const totalDepositedWei = p.totalDepositedWei + weiAmount
    const livePlan = cheapestPlan(state.market)
    patch(id, () => ({
      ...p,
      state: 'Active' as PoolState,
      activatedAt,
      holders,
      totalDepositedWei,
      peakFundingBps: livePlan
        ? withPeak(p, totalDepositedWei, requiredWei(livePlan))
        : p.peakFundingBps,
    }))

    store.attemptExecution(id)
  },

  /**
   * Sweep if the pool can afford the current plan and every listing in it is
   * still live at or below its quoted price.
   *
   * A failed verification is not a failure of the pool: it re-quotes, stays
   * Active, and reports `blocked` until the next attempt resolves it either
   * way. A sniped listing must not burn the window.
   */
  attemptExecution(id: number) {
    const p = find(id)
    if (p.state !== 'Active') return
    // A deferred pool is holding off on purpose. It resumes through
    // resumeSweep, which re-prices first — otherwise the deposit that funded
    // the pool would sweep straight past the state it was asked to show.
    if (state.blockedPoolId === id) return

    // Quote once, then verify what was quoted. A plan captured a moment ago is
    // what a real executor would be holding.
    let plan = state.quotedPlan ?? cheapestPlan(state.market)
    if (!plan) return
    if (p.totalDepositedWei < requiredWei(plan)) {
      set({ blockedPoolId: null, quotedPlan: null })
      return
    }

    if (!planIsFillable(plan, state.market)) {
      // A stale quote is not an incident on its own: re-price against the
      // market as it stands and carry on. The pool reports a deferred sweep
      // only when the mock was asked to show one (see deferSweep) — otherwise
      // a plan restored from shared state, naming a listing this browser never
      // loaded, would surface as a failure nobody chose to see.
      const requoted = cheapestPlan(state.market)
      if (
        !requoted ||
        p.totalDepositedWei < requiredWei(requoted) ||
        !planIsFillable(requoted, state.market)
      ) {
        set({ quotedPlan: requoted })
        return
      }
      plan = requoted
    }

    set({ quotedPlan: plan })

    if (!hasHeadroom(state.totalSupplyWei)) throw new Error('No supply headroom remains')

    const acquiredTokenIds = plan.items.flatMap(i => i.tokenIds)
    const survivor = finalTokenId(plan.items)
    const settledBase: Pool = {
      ...p,
      state: 'Distributed',
      executedPlan: plan,
      ethSpentWei: plan.quoteWei,
      blkchkMinted: SINGLE_CHECK_UNITS,
      feeUnits: 0n,
      acquiredTokenIds,
      finalTokenId: survivor,
      finalColorIndex: mockColorIndex(survivor),
      closedAt: state.nowSeconds,
      goalAtCloseWei: requiredWei(plan),
      peakFundingBps: withPeak(p, p.totalDepositedWei, requiredWei(plan)),
    }

    set({
      blockedPoolId: null,
      quotedPlan: defaultPlan(),
      totalSupplyWei: state.totalSupplyWei + SINGLE_CHECK_UNITS,
      pools: [
        ...state.pools.map(x =>
          x.id !== id ? x : { ...settledBase, feeUnits: feeUnitsWithDust(settledBase, SINGLE_CHECK_UNITS) },
        ),
        succeed(id),
      ],
      // The bought listings leave the market.
      market: {
        ...state.market,
        listings: state.market.listings.map(l =>
          acquiredTokenIds.includes(l.tokenId) ? { ...l, available: false } : l,
        ),
      },
    })
  },

  claim(id: number) {
    const p = find(id)
    const account = state.account
    if (!account) throw new Error('Connect a wallet first')
    if (p.state !== 'Distributed' && p.state !== 'Refunding') throw new Error('Nothing to claim yet')
    if (!p.holders.some(h => h.address === account)) throw new Error('Nothing to claim')
    if (p.claimedBy.includes(account)) throw new Error('Already claimed')
    patch(id, () => ({ ...p, claimedBy: [...p.claimedBy, account] }))
  },

  /** Permissionless in the contract, so it is permissionless here too. */
  expire(id: number) {
    const p = find(id)
    if (p.state !== 'Active') throw new Error('Pool is not expirable')
    if (state.nowSeconds <= windowEnds(p)) throw new Error('The window has not closed')
    const closingPlan = cheapestPlan(state.market)
    set({
      blockedPoolId: null,
      quotedPlan: defaultPlan(),
      pools: [
        ...state.pools.map(x =>
          x.id !== id
            ? x
            : {
                ...p,
                state: 'Refunding' as PoolState,
                refundReason: 'window-expired' as const,
                closedAt: state.nowSeconds,
                goalAtCloseWei: closingPlan ? requiredWei(closingPlan) : null,
              },
        ),
        succeed(id),
      ],
    })
  },

  // ── dev controls ──────────────────────────────────────────────────────────

  connect() { set({ account: DEFAULT_ACCOUNT }) },
  disconnect() { set({ account: null }) },
  setAccount(address: string | null) { set({ account: address }) },

  /**
   * Fund the current pool to a share of its target, padding with a filler
   * wallet. Deliberately does NOT attempt execution, so 100% can be inspected
   * before the sweep runs.
   */
  setFundingBps(id: number, bps: number) {
    const p = find(id)
    const plan = cheapestPlan(state.market)
    if (!plan) return
    const target = (requiredWei(plan) * BigInt(bps)) / 10_000n

    const account = state.account
    const mine = account ? (p.holders.find(h => h.address === account)?.depositedWei ?? 0n) : 0n
    const mineKept = mine > target ? target : mine
    const filler = target - mineKept

    patch(id, () => ({
      ...p,
      state: bps > 0 ? ('Active' as PoolState) : ('Inactive' as PoolState),
      activatedAt: bps > 0 ? (p.activatedAt ?? state.nowSeconds) : null,
      holders: [
        ...(mineKept > 0n && account ? [{ address: account, ens: null, depositedWei: mineKept }] : []),
        ...(filler > 0n ? [{ ...FILLER_HOLDER, depositedWei: filler }] : []),
      ],
      totalDepositedWei: target,
      peakFundingBps: withPeak(p, target, requiredWei(plan)),
      // A dev jump must not carry settlement figures forward from a prior pass.
      executedPlan: null,
      ethSpentWei: 0n,
      blkchkMinted: 0n,
      feeUnits: 0n,
      acquiredTokenIds: [],
      finalTokenId: null,
      finalColorIndex: null,
      claimedBy: [],
      closedAt: null,
      goalAtCloseWei: null,
    }))
    // A dev jump to a funding level is a fresh quote, not a held one.
    // Keep whatever plan the pool intends — jumping to a funding level is a
    // statement about money raised, not about what is being bought.
    set({ blockedPoolId: null, quotedPlan: state.quotedPlan ?? cheapestPlan(state.market) })
  },

  setPoolState(id: number, target: PoolState) {
    if (target === 'Inactive') { store.setFundingBps(id, 0); return }
    if (target === 'Active') { store.setFundingBps(id, 5_000); return }
    if (target === 'Distributed') {
      store.setFundingBps(id, 10_000)
      store.attemptExecution(id)
      return
    }
    store.setFundingBps(id, 4_000)
    const p = find(id)
    set({
      pools: [
        ...state.pools.map(x =>
          x.id !== id
            ? x
            : {
                ...p,
                state: 'Refunding' as PoolState,
                refundReason: 'window-expired' as const,
                closedAt: state.nowSeconds,
                goalAtCloseWei: cheapestPlan(state.market)
                  ? requiredWei(cheapestPlan(state.market)!)
                  : null,
              },
        ),
        succeed(id),
      ],
    })
  },

  /**
   * Take a listing off the market. The only way to reach the `blocked` state
   * and the re-quote path, which is why it exists.
   */
  snipeCheapestListing() {
    const plan = cheapestPlan(state.market)
    const target = plan?.items[0]?.tokenIds[0]
    if (target === undefined) return
    set({
      market: {
        ...state.market,
        listings: state.market.listings.map(l =>
          l.tokenId === target ? { ...l, available: false } : l,
        ),
      },
    })
    // The pool may now be short again, or blocked on a plan it can no longer
    // fill. Re-evaluating here is what makes that visible without a deposit.
    try { store.attemptExecution(currentId()) } catch { /* no open pool */ }
  },

  /** Move every listing's price by a percentage, so the target can be seen moving. */
  nudgePrices(percent: number) {
    const factor = BigInt(100 + percent)
    // Prices moved, so the adopted basket is stale by definition: drop it and
    // let the local DP re-quote, exactly as it does after a snipe.
    set({
      quotedPlan: null,
      market: {
        ...state.market,
        listings: state.market.listings.map(l => ({
          ...l,
          priceWei: (l.priceWei * factor) / 100n,
        })),
      },
    })
    try { store.attemptExecution(currentId()) } catch { /* no open pool */ }
  },

  /**
   * Force the plan onto one route by making the other uneconomic. Route is
   * derived from prices now, so this moves prices rather than setting a flag.
   */
  forceRoute(route: 'BuySingle' | 'CompositeLadder') {
    const cheapSingle = 2_000_000_000_000_000_000n
    const dearSingle = 60_000_000_000_000_000_000n
    // Same reason as nudgePrices: the point of this control is to make the DP
    // choose again.
    set({
      quotedPlan: null,
      market: {
        ...state.market,
        listings: state.market.listings.map(l =>
          l.tier === 1
            ? { ...l, priceWei: route === 'BuySingle' ? cheapSingle : dearSingle, available: true }
            : l,
        ),
      },
    })
  },

  /**
   * Walk the pool to a chosen ending.
   *
   * The mock exists to be shown, and its interesting states are minutes or
   * days apart: a sweep needs the pool funded, a re-quote needs a listing to
   * disappear at the wrong moment, a refund needs 72 hours to pass. Rather
   * than making someone assemble each one from the dev strip, the deposit
   * control offers them directly.
   */
  runScenario(id: number, kind: 'sweep' | 'requote' | 'refund') {
    // Nothing here tops the pool up or forces a state: the deposit that was
    // just made is what decides. The picker only offers an outcome the pool
    // has actually earned, so a sweep here means the money is really there.
    if (kind === 'sweep') {
      store.attemptExecution(id)
      return
    }
    if (kind === 'requote') {
      store.deferSweep(id)
      return
    }
    // The clock runs out; settling is still somebody's job. The contract's
    // expire() is permissionless for exactly this reason, and the card offers
    // it as "Settle the pool" — pressing it is what closes this pool and opens
    // the next one.
    store.advanceClock(WINDOW_SECONDS + 1)
  },

  /**
   * Show the pool holding off on a sweep because a listing moved under it.
   *
   * Takes the listing out of the market and flags the pool in one step, with
   * no execution attempt in between: an attempt would re-price and sweep, and
   * the deferred state would never be visible. Set explicitly rather than
   * inferred, so it appears when someone asked to see it and never by surprise.
   */
  deferSweep(id: number) {
    const plan = state.quotedPlan ?? cheapestPlan(state.market)
    const taken = plan?.items[0]?.tokenIds[0]
    set({
      blockedPoolId: id,
      quotedPlan: null,
      market:
        taken === undefined
          ? state.market
          : {
              ...state.market,
              listings: state.market.listings.map(l =>
                l.tokenId === taken ? { ...l, available: false } : l,
              ),
            },
    })
  },

  /**
   * Come back from a deferred sweep: price the market as it stands now, and
   * go. This is the "tries again" the card promises, and the only thing that
   * clears the block.
   */
  resumeSweep(id: number) {
    set({ blockedPoolId: null, quotedPlan: cheapestPlan(state.market) })
    store.attemptExecution(id)
  },

  /**
   * Run the window down to its last ten seconds and let it tick.
   *
   * The mock clock only moves when something moves it, which makes the one
   * moment worth watching — the window closing on a pool that is either funded
   * or not — impossible to actually watch. This drops the clock to T-10s and
   * advances it a second at a time, settling the pool when it runs out: a
   * funded pool sweeps, a short one refunds. Exactly what the contract does.
   */
  speedUp(id: number) {
    const p = find(id)
    if (p.state !== 'Active') throw new Error('Only a funding pool has a window')
    stopClock()
    set({ nowSeconds: windowEnds(p) - 10 })

    clockTimer = setInterval(() => {
      const pool = state.pools.find(x => x.id === id)
      if (!pool || pool.state !== 'Active') { stopClock(); return }

      if (state.nowSeconds > windowEnds(pool)) {
        // Stop at the close and leave the pool there. Settling is a separate
        // act — permissionless in the contract, "Settle the pool" on the card
        // — and the next pool opens when someone performs it, not when the
        // clock happens to pass.
        stopClock()
        return
      }
      set({ nowSeconds: state.nowSeconds + 1 })
    }, 1000)
  },

  isCountingDown: () => clockTimer !== null,

  restoreMarket() { set({ market: seedMarket(), blockedPoolId: null, quotedPlan: null }) },

  setSupplyExhausted(on: boolean) {
    set({ totalSupplyWei: on ? BLKCHK_MAX_SUPPLY - SINGLE_CHECK_UNITS / 2n : SEED_TOTAL_SUPPLY })
  },

  advanceClock(seconds: number) { set({ nowSeconds: state.nowSeconds + seconds }) },

  reset() {
    stopClock()
    // Keep what came from production: the two routes, and the listings behind
    // them. A re-fetch only happens on mount, so dropping the routes would
    // strand the page on a locally-derived plan with no way to switch views —
    // and dropping the listings would send the next re-quote back to the
    // seeded market, whose invented token ids have no artwork to render. The
    // seeded market is only kept when nothing real has arrived yet.
    const { routeOptions, marketIsLive } = state
    const market = marketIsLive ? state.market : seedMarket()
    state = { ...initial(), routeOptions, market, marketIsLive }
    const { single, ladder } = routeOptions
    state.quotedPlan =
      single && ladder ? (single.quoteWei <= ladder.quoteWei ? single : ladder) : single ?? ladder
    listeners.forEach(l => l())
    persist()
  },

  /** Drop the shared row as well as the local state. */
  async resetShared() {
    await clearState()
    store.reset()
  },

  isShared: () => isDbEnabled(),

  /**
   * Show the pool as if it were taking the other route. Mock-only: production
   * takes whichever is cheaper, and this exists so both card layouts can be
   * reviewed against real data rather than one of them going unseen for weeks.
   * It stays available while a pool is funding: on chain that plan is what
   * people deposited against and is not a view setting, but nobody deposited
   * into a mock.
   */
  setRouteView(route: 'BuySingle' | 'CompositeLadder') {
    const next = route === 'BuySingle' ? state.routeOptions.single : state.routeOptions.ladder
    if (!next) throw new Error(`No ${route} plan in the latest snapshot`)
    set({ quotedPlan: next })
  },
}

export type { Listing }

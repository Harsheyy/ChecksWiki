import { BLKCHK_MAX_SUPPLY, BUFFER_BPS_COMPOSITE, BUFFER_BPS_SINGLE, SINGLE_CHECK_UNITS, TICKETS }
  from '../data/constants'
import { maxCostFromQuote } from '../data/math'
import type { AcquisitionPlan, AcquisitionRoute, Pool, PoolState } from '../data/types'
import { SEED_NOW, SEED_TOTAL_SUPPLY, nextPool, seedPools } from './seed'

/** Whether another pool's worth of $BLKCHK can still be minted. */
function hasHeadroom(totalSupplyWei: bigint): boolean {
  return BLKCHK_MAX_SUPPLY - totalSupplyWei >= SINGLE_CHECK_UNITS
}

export interface StoreState {
  pools: Pool[]
  /** Mock clock. Deadlines are compared against this, never Date.now(). */
  nowSeconds: number
  /** null = wallet disconnected. */
  account: string | null
  isOperator: boolean
  /** Drives supplyHeadroom() and the "N pools remaining, ever" counter. */
  totalSupplyWei: bigint
}

const DEFAULT_ACCOUNT = '0x0ad9c3f57e4c0297040def86acb22ba9a2da38a1'

function initial(): StoreState {
  return {
    pools: seedPools(),
    nowSeconds: SEED_NOW,
    account: DEFAULT_ACCOUNT,
    isOperator: false,
    totalSupplyWei: SEED_TOTAL_SUPPLY,
  }
}

let state: StoreState = initial()
const listeners = new Set<() => void>()

function set(next: Partial<StoreState>) {
  state = { ...state, ...next }
  listeners.forEach(l => l())
}

/** Replace one pool by id, leaving the rest untouched. */
function patch(id: number, fn: (p: Pool) => Pool) {
  set({ pools: state.pools.map(p => (p.id === id ? fn(p) : p)) })
}

function find(id: number): Pool {
  const p = state.pools.find(x => x.id === id)
  if (!p) throw new Error(`No pool ${id}`)
  return p
}

function liveId(): number | null {
  const p = state.pools.find(x => x.state === 'Open' || x.state === 'Filled')
  return p ? p.id : null
}

/**
 * A representative plan for a route, taken from the most recent seeded pool that
 * used it — the newest quote is the one worth comparing a live pool against.
 */
function planFor(route: AcquisitionRoute, base: AcquisitionPlan): AcquisitionPlan {
  const seeded = seedPools().filter(p => p.plan.route === route)
  const seedPool = seeded[seeded.length - 1]
  if (!seedPool) return base
  return { ...seedPool.plan }
}

export const store = {
  getSnapshot: (): StoreState => state,

  subscribe(cb: () => void): () => void {
    listeners.add(cb)
    return () => { listeners.delete(cb) }
  },

  // ── participant actions ───────────────────────────────────────────

  buyTickets(id: number, count: number) {
    const p = find(id)
    if (p.state !== 'Open') throw new Error('Pool is not open')
    if (state.nowSeconds > p.saleDeadline) throw new Error('Sale is closed')
    if (count <= 0) throw new Error('Ticket count must be positive')
    if (p.ticketsSold + count > Number(TICKETS)) throw new Error('Sold out')
    const account = state.account
    if (!account) throw new Error('Connect a wallet first')

    const existing = p.holders.find(h => h.address === account)
    const holders = existing
      ? p.holders.map(h => (h.address === account ? { ...h, tickets: h.tickets + count } : h))
      : [...p.holders, { address: account, ens: null, tickets: count }]
    const ticketsSold = p.ticketsSold + count

    patch(id, () => ({
      ...p,
      holders,
      ticketsSold,
      state: ticketsSold === Number(TICKETS) ? 'Filled' : 'Open',
    }))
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
    const deadline = p.state === 'Open' ? p.saleDeadline
      : p.state === 'Filled' ? p.executeDeadline
      : null
    if (deadline === null) throw new Error('Pool is not expirable')
    if (state.nowSeconds <= deadline) throw new Error('Deadline not reached')
    patch(id, () => ({
      ...p,
      state: 'Refunding',
      refundReason: p.state === 'Open' ? 'sale-deadline' : 'execute-deadline',
      closedAt: state.nowSeconds,
    }))
  },

  // ── operator actions ──────────────────────────────────────────────

  /**
   * Sweep a filled pool: spend under the ceiling, mint the target. Opening the
   * next pool is a separate, operator-initiated step (see createPool) so the
   * pool that opens always carries the quote the operator was shown, rather
   * than a default this function would otherwise have to invent.
   */
  execute(id: number) {
    const p = find(id)
    if (p.state !== 'Filled') throw new Error('Pool is not filled')
    if (state.nowSeconds > p.executeDeadline) throw new Error('Execute deadline passed')
    // Minting past MAX_SUPPLY reverts on chain, so the sweep cannot land here
    // either. Without this the headroom goes negative and every "remains
    // unminted" line renders a negative balance.
    if (!hasHeadroom(state.totalSupplyWei)) throw new Error('No supply headroom remains')

    // Land a little under the quote so there is always a visible surplus to refund.
    const ethSpentWei = (p.plan.quoteWei * 9_900n) / 10_000n
    const feePaidWei = (ethSpentWei * BigInt(p.serviceFeeBps)) / 10_000n
    if (ethSpentWei + feePaidWei > p.maxCostWei) throw new Error('Cost ceiling exceeded')

    set({
      totalSupplyWei: state.totalSupplyWei + SINGLE_CHECK_UNITS,
      pools: state.pools.map(x => x.id !== id ? x : {
        ...x,
        state: 'Distributed' as PoolState,
        ethSpentWei,
        feePaidWei,
        blkchkMinted: SINGLE_CHECK_UNITS,
        acquiredTokenIds: x.plan.items.flatMap(i => i.tokenIds),
        closedAt: state.nowSeconds,
      }),
    })
  },

  /**
   * Open the pool the operator was quoted. The quote and route are passed in
   * rather than assumed, so the created pool's ceiling and ticket price are the
   * ones the operator screen showed a click earlier.
   */
  createPool(quoteWei: bigint, route: AcquisitionRoute) {
    if (liveId() !== null) throw new Error('A pool is already live')
    if (!hasHeadroom(state.totalSupplyWei)) throw new Error('No supply headroom remains')
    const id = Math.max(...state.pools.map(p => p.id)) + 1
    set({ pools: [...state.pools, nextPool(id, state.nowSeconds, quoteWei, route)] })
  },

  // ── dev controls ──────────────────────────────────────────────────

  connect() { set({ account: DEFAULT_ACCOUNT }) },
  disconnect() { set({ account: null, isOperator: false }) },
  setAccount(address: string | null) {
    set({ account: address, isOperator: address === null ? false : state.isOperator })
  },
  /** Operator actions are wallet-signed on chain, so there is no operator
   *  without an account. */
  setOperatorMode(on: boolean) {
    if (on && !state.account) throw new Error('Connect a wallet first')
    set({ isOperator: on })
  },

  /** Fill a pool to exactly n tickets, padding with a filler wallet. */
  setFillLevel(id: number, n: number) {
    const p = find(id)
    const account = state.account
    const mine = account ? (p.holders.find(h => h.address === account)?.tickets ?? 0) : 0
    const filler = Math.max(0, n - mine)
    const mineTickets = Math.min(mine, n)
    const holders = [
      ...(mineTickets > 0 && account ? [{ address: account, ens: null, tickets: mineTickets }] : []),
      ...(filler > 0
        ? [{ address: '0xf111e40000000000000000000000000000000000', ens: 'pool.eth', tickets: filler }]
        : []),
    ]
    patch(id, () => ({
      ...p,
      holders,
      ticketsSold: n,
      state: n === Number(TICKETS) ? 'Filled' : 'Open',
      // A dev jump into Open/Filled must not carry settlement figures forward
      // from a prior Distributed pass — only execute() may set these.
      ethSpentWei: 0n,
      feePaidWei: 0n,
      blkchkMinted: 0n,
      acquiredTokenIds: [],
      claimedBy: [],
      closedAt: null,
    }))
  },

  /** Jump straight to a state, filling and settling as that state requires. */
  setPoolState(id: number, target: PoolState) {
    if (target === 'Open') { store.setFillLevel(id, 40); return }
    if (target === 'Filled') { store.setFillLevel(id, Number(TICKETS)); return }
    if (target === 'Distributed') {
      store.setFillLevel(id, Number(TICKETS))
      store.execute(id)
      return
    }
    store.setFillLevel(id, 40)
    const p = find(id)
    patch(id, () => ({
      ...p, state: 'Refunding', refundReason: 'sale-deadline', closedAt: state.nowSeconds,
    }))
  },

  setRoute(id: number, route: AcquisitionRoute) {
    const p = find(id)
    const plan: AcquisitionPlan = {
      ...planFor(route, p.plan),
      route,
      bufferBps: route === 'CompositeLadder' ? BUFFER_BPS_COMPOSITE : BUFFER_BPS_SINGLE,
    }
    // The ceiling is fixed before the first ticket sells and can never be
    // raised, so a route swap cannot restate what existing holders already paid.
    // Reset the fill instead: the dev control opens a fresh pool on the new
    // route rather than producing a state the product forbids.
    patch(id, () => ({
      ...p,
      plan,
      maxCostWei: maxCostFromQuote(plan.quoteWei, plan.bufferBps),
      state: 'Open' as PoolState,
      holders: [],
      ticketsSold: 0,
    }))
  },

  setSupplyExhausted(on: boolean) {
    set({ totalSupplyWei: on ? BLKCHK_MAX_SUPPLY - SINGLE_CHECK_UNITS / 2n : SEED_TOTAL_SUPPLY })
  },

  advanceClock(seconds: number) { set({ nowSeconds: state.nowSeconds + seconds }) },

  reset() { state = initial(); listeners.forEach(l => l()) },
}

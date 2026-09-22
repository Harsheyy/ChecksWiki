import { useEffect, useId, useRef, useState, type CSSProperties } from 'react'
import { ACCELERATOR_ADDRESS, contractExplorerUrl } from '../data/chain'
import { CHECKS_PATH } from '../checksPath'
import { useAccelerator } from '../data/useAccelerator'
import { useCheckColor, usePredictedCheck } from '../data/usePredictedCheck'
import { WINDOW_SECONDS } from '../data/constants'
import { formatEth, formatUnits } from '../data/format'

/**
 * How this works.
 *
 * Four scenes carry the mechanism — pool, buy, merge, claim — so the page can
 * be understood without reading. They are drawn from the live pool, not a
 * made-up example: the fill is this pool's funding, the merge is this plan's
 * bag collapsing into the check it will actually produce, and the split is
 * these depositors' real shares. With no live pool they fall back to a
 * generic example.
 *
 * They play one at a time, in order, while the section is on screen: all four
 * moving at once asked the reader to watch four things and follow none.
 *
 * The full rules stay underneath, folded, because they are the contract's
 * actual terms and someone about to deposit should be able to find every one.
 */

const RULES: { title: string; body: string }[] = [
  {
    title: 'A pool waits, already priced',
    body: 'It tracks the cheapest way to end up holding one single Check: buying one outright, or buying smaller checks and merging them. The market decides which, and it can change hour to hour.',
  },
  {
    title: 'The first deposit starts the clock',
    body: 'That opens a 72-hour window. Deposit any amount of ETH — your share of everything that follows is the share of the pool you put in.',
  },
  {
    title: 'Opening a position has a minimum',
    body: 'A fixed amount, set when the contract was deployed and unchangeable afterwards. It keeps the depositor list short enough for the payout to iterate over. Unlike the target it never moves, so it cannot go stale between quoting it and sending it. Top-ups have no minimum, and a rising target never invalidates a position you already hold.',
  },
  {
    title: 'The target moves',
    body: 'Checks get bought and relisted, so the quote keeps changing until the moment the pool buys. A pool can be fully funded one minute and short the next. You are never asked for more.',
  },
  {
    title: 'The pool buys on its own',
    body: 'As soon as it can afford the plan and every check in that plan is still listed, the purchase and the merges run in a single transaction. Nobody approves it, and whoever pays the gas is repaid from the pool.',
  },
  {
    title: 'You know the result before it happens',
    body: 'The merge order is fixed and the lowest token id always survives, so the exact check the pool will produce — its colours included — can be worked out before it spends anything.',
  },
  {
    title: 'You claim your share',
    body: 'The single check goes into the Black Check contract, which mints $BLKCHK. You receive your share of that mint less a 1% fee, plus your share of any ETH the pool did not spend.',
  },
  {
    title: 'If it does not fund in time, you get everything back',
    body: 'Anyone can settle an expired pool — you never wait on us — and a pool that did not buy anything charges no fee.',
  },
]

/* Colours from Source/EightyColors.sol, for the fallback example, so even the
 * made-up checks are ones the contract could render. */
const PALETTE = ['#E84AA9', '#F2A93C', '#5FCD8C', '#4576D0', '#FF7F8E', '#F9DA4D', '#6C31D7', '#3EB8A1']

/** How long each scene holds the spotlight. Matches --beat in index.css. */
const SCENE_MS = 4500

/** Everything the scenes draw from the pool, flattened for the SVGs. */
interface Live {
  /** Raised over target; 1 is funded. */
  raised: number
  /** Remaining fraction of the 72h window; 1 before the first deposit. */
  windowLeft: number
  hoursLeft: number | null
  raisedEth: string | null
  targetEth: string | null
  single: boolean
  outputId: number | null
  outputColor: string
  /** What goes into the merge, lowest id first. Empty for a single. */
  inputs: { id: number; color: string }[]
  tokenCount: number
  merges: number
  shares: { frac: number; you: boolean }[]
  netUnits: string | null
  depositors: number
}

/** At most this many bought tokens are drawn; the rest are counted. */
const MAX_INPUTS = 12

function useLive(): Live {
  const { currentPool: pool, plan, predicted, fundingBps, requiredWei, windowEndsAt, now, account } = useAccelerator()

  const single = plan?.route === 'BuySingle'
  const bought = (plan?.items.flatMap(i => i.tokenIds) ?? []).sort((a, b) => a - b)
  const outputId = single ? bought[0] ?? null : predicted?.tokenId ?? null

  // Same two sources PlanArt uses: a single is read as it is stored, a
  // composite is simulated through the ladder. Both hooks run every render
  // and one is idle, since hooks cannot be called conditionally.
  const composed = usePredictedCheck(single ? [] : predicted?.steps ?? [], single ? null : outputId)
  const singleColor = useCheckColor(single ? outputId : null)

  const secondsLeft = windowEndsAt === null ? null : Math.max(0, windowEndsAt - now)
  const total = pool?.totalDepositedWei ?? 0n
  const holders = [...(pool?.holders ?? [])].sort((a, b) => (b.depositedWei > a.depositedWei ? 1 : -1))
  const me = account?.toLowerCase()

  // Five segments at most; everyone smaller shares the last one, unless it is you.
  const shares = total === 0n ? [] : holders.slice(0, 5).map(h => ({
    frac: Number((h.depositedWei * 10_000n) / total) / 10_000,
    you: h.address.toLowerCase() === me,
  }))
  const rest = 1 - shares.reduce((n, sh) => n + sh.frac, 0)
  if (holders.length > 5 && rest > 0) shares.push({ frac: rest, you: holders.slice(5).some(h => h.address.toLowerCase() === me) })

  const net = plan ? plan.resultingUnits - (plan.resultingUnits * 100n) / 10_000n : null

  return {
    raised: fundingBps / 10_000,
    windowLeft: secondsLeft === null ? 1 : secondsLeft / WINDOW_SECONDS,
    hoursLeft: secondsLeft === null ? null : Math.ceil(secondsLeft / 3600),
    raisedEth: pool ? formatEth(total, 2) : null,
    targetEth: requiredWei === null ? null : formatEth(requiredWei, 2),
    single,
    outputId,
    outputColor: (single ? singleColor : composed.color) ?? PALETTE[2],
    inputs: single ? [] : bought.slice(0, MAX_INPUTS).map((id, i) => ({
      id,
      color: composed.inputColors.get(id) ?? PALETTE[i % PALETTE.length],
    })),
    tokenCount: bought.length,
    merges: predicted?.merges ?? 0,
    shares,
    netUnits: net === null ? null : formatUnits(net, 4),
    depositors: holders.length,
  }
}

/**
 * A check glyph whose box is (x, y, size). CHECKS_PATH is drawn in a 36-unit
 * frame with the glyph at 8–28, hence the offset. Animate the <g> around it,
 * never this path: a CSS transform would replace the placement attribute.
 */
function Glyph({ x, y, size, className, fill }: {
  x: number; y: number; size: number; className?: string; fill?: string
}) {
  const s = size / 20
  return (
    <path
      className={className}
      fill={fill}
      fillRule="evenodd"
      clipRule="evenodd"
      transform={`translate(${x - 8 * s},${y - 8 * s}) scale(${s})`}
      d={CHECKS_PATH}
    />
  )
}

/** CSS custom properties, typed loosely enough for React's style prop. */
const vars = (v: Record<string, string | number>) => v as CSSProperties

/** 01 — deposits fall in, the check fills to this pool's level, the clock runs. */
function PoolScene({ live }: { live: Live }) {
  const clip = useId()
  const C = 2 * Math.PI * 36
  const level = Math.max(0.04, Math.min(1, live.raised))
  return (
    <svg
      viewBox="0 0 160 100"
      className="scene-svg"
      aria-hidden="true"
      style={vars({ '--level': level, '--ring-off': C * (1 - live.windowLeft), '--c': C })}
    >
      <defs>
        <clipPath id={clip}><Glyph x={58} y={36} size={44} /></clipPath>
      </defs>
      <circle cx="80" cy="58" r="36" className="sc-ring" />
      <circle cx="80" cy="58" r="36" className="sc-ring-run" strokeDasharray={C} transform="rotate(-90 80 58)" />
      <text x="122" y="24" className="sc-label">{live.hoursLeft === null ? '72h' : `${live.hoursLeft}h left`}</text>
      <Glyph x={58} y={36} size={44} className="sc-glyph" />
      <g clipPath={`url(#${clip})`}>
        <rect x="58" y="36" width="44" height="44" className="sc-fill sc-pool-fill" />
      </g>
      <g className="sc-drops">
        <circle cx="68" cy="2" r="2" />
        <circle cx="80" cy="2" r="3.5" />
        <circle cx="92" cy="2" r="2.5" />
      </g>
    </svg>
  )
}

/* The bar spans 0–125% of the target, so the target sits at 80% of it and a
 * funded pool visibly reaches it rather than filling the whole track. */
const BAR_X = 16
const BAR_W = 128
const TARGET_AT = 0.8

/** 02 — raised climbs to where this pool is, the rest is still to come, then it buys. */
function BuyScene({ live }: { live: Live }) {
  const raisedW = Math.min(live.raised, 1.25) * TARGET_AT
  const targetX = BAR_X + BAR_W * TARGET_AT
  const gapX = BAR_X + BAR_W * raisedW
  return (
    <svg viewBox="0 0 160 100" className="scene-svg" aria-hidden="true" style={vars({ '--raised-w': raisedW })}>
      <rect x={BAR_X} y="54" width={BAR_W} height="8" className="sc-track" />
      <rect x={BAR_X} y="54" width={BAR_W} height="8" className="sc-fill sc-buy-fill" />
      {gapX < targetX && (
        <rect x={gapX} y="54" width={targetX - gapX} height="8" className="sc-ghost" />
      )}
      <g className="sc-target">
        <line x1={targetX} y1="44" x2={targetX} y2="70" />
        <text x={targetX} y="82" className="sc-label" textAnchor="middle">target</text>
      </g>
      <text x={BAR_X} y="46" className="sc-label">raised</text>
      <g className="sc-bought">
        <Glyph x={targetX - 10} y={12} size={20} fill={live.outputColor} />
      </g>
    </svg>
  )
}

/** 03 — this plan's bag converges on the check it produces. A single just arrives. */
function MergeScene({ live }: { live: Live }) {
  const inputs = live.single ? [] : live.inputs.length > 0
    ? live.inputs
    : PALETTE.map((color, id) => ({ id, color }))
  const cols = Math.min(6, Math.max(2, Math.ceil(inputs.length / 2)))
  const size = 12
  const gap = 20
  const startX = 80 - ((cols - 1) * gap + size) / 2
  return (
    <svg viewBox="0 0 160 100" className="scene-svg" aria-hidden="true">
      {inputs.map((t, i) => {
        const x = startX + (i % cols) * gap
        const y = 16 + Math.floor(i / cols) * gap
        return (
          <g
            key={t.id}
            className="sc-input"
            style={vars({ '--dx': `${80 - (x + size / 2)}px`, '--dy': `${38 - (y + size / 2)}px` })}
          >
            <Glyph x={x} y={y} size={size} fill={t.color} />
          </g>
        )
      })}
      <g className={live.single ? 'sc-single' : 'sc-merged'}>
        <Glyph x={66} y={24} size={28} fill={live.outputColor} />
        {live.outputId !== null && (
          <text x="80" y="68" className="sc-label sc-label-strong" textAnchor="middle">#{live.outputId}</text>
        )}
      </g>
      {!live.single && live.tokenCount > inputs.length && (
        <text x="80" y="88" className="sc-label sc-inputs-more" textAnchor="middle">
          +{live.tokenCount - inputs.length} more
        </text>
      )}
    </svg>
  )
}

/** 04 — the single drops into Black Check, and $BLKCHK splits by real share. */
function ClaimScene({ live }: { live: Live }) {
  const shares = live.shares.length > 0
    ? live.shares
    : [{ frac: 0.5, you: false }, { frac: 0.3, you: true }, { frac: 0.2, you: false }]
  const W = 112
  const segments = shares.map((sh, i) => ({
    ...sh,
    i,
    x: 24 + W * shares.slice(0, i).reduce((n, prev) => n + prev.frac, 0),
    w: Math.max(1, W * sh.frac - 2),
  }))
  const mine = segments.find(sg => sg.you)
  return (
    <svg viewBox="0 0 160 100" className="scene-svg" aria-hidden="true">
      <g className="sc-drop-in">
        <Glyph x={71} y={0} size={18} fill={live.outputColor} />
      </g>
      <g className="sc-black">
        <rect x="58" y="24" width="44" height="44" rx="2" className="sc-card" />
        <Glyph x={66} y={32} size={28} className="sc-black-glyph" />
      </g>
      <text x="108" y="50" className="sc-label">→ $BLKCHK</text>
      {segments.map(sg => (
        <rect
          key={sg.i}
          x={sg.x} y="80" width={sg.w} height="6"
          className={`sc-share${sg.you ? ' sc-share--you' : ''}`}
          style={vars({ '--i': sg.i })}
        />
      ))}
      {mine && (
        <text x={mine.x + mine.w / 2} y="97" className="sc-label sc-label-you" textAnchor="middle">you</text>
      )}
    </svg>
  )
}

interface Scene {
  key: string
  Art: (p: { live: Live }) => React.JSX.Element
  title: (l: Live) => string
  body: (l: Live) => string
  /** One line of this pool's numbers, or null to show nothing. */
  fact: (l: Live, pool: boolean) => string | null
}

const SCENES: Scene[] = [
  {
    key: 'pool',
    Art: PoolScene,
    title: () => 'Everyone chips in',
    body: () => 'The first deposit starts a 72-hour clock. Put in any amount; your share is your slice of the pool.',
    fact: (l, pool) => !pool ? null
      : l.hoursLeft === null ? 'Waiting for the first deposit'
      : `${Math.round(l.raised * 100)}% raised · ${l.hoursLeft}h left`,
  },
  {
    key: 'buy',
    Art: BuyScene,
    title: () => 'It buys itself',
    body: () => 'The target is the cheapest route to one single check, and it moves with the market. Once the pool covers it, it buys. Nobody presses a button.',
    fact: (l, pool) => pool && l.targetEth ? `${l.raisedEth} of ${l.targetEth} ETH` : null,
  },
  {
    key: 'merge',
    Art: MergeScene,
    title: l => (l.single ? 'Bought as one' : 'Merged down to one'),
    body: l => l.single
      ? 'Right now a single check is cheaper bought outright than composed, so there is nothing to merge. The market decides which, and it can change hour to hour.'
      : 'Smaller checks are cheaper right now, so it buys those and merges them in the same transaction. The lowest token id survives, so the result is known in advance.',
    fact: l => l.outputId === null ? null
      : l.single ? `#${l.outputId}, bought outright`
      : `${l.tokenCount} checks → #${l.outputId}, ${l.merges} merges`,
  },
  {
    key: 'claim',
    Art: ClaimScene,
    title: () => 'You claim $BLKCHK',
    body: () => 'The single goes into Black Check, which mints $BLKCHK. You claim your share of the mint, after a 1% fee, along with your share of any ETH the pool did not spend.',
    fact: (l, pool) => pool && l.netUnits && l.depositors > 0
      ? `≈${l.netUnits} $BLKCHK across ${l.depositors} depositor${l.depositors === 1 ? '' : 's'}`
      : null,
  },
]

function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

/**
 * Which scene is playing, and a counter that remounts it so its animations
 * start from zero. Runs only while the section is on screen, so a reader who
 * scrolls down arrives at scene one rather than mid-way through scene three.
 * Null under reduced motion: every scene then sits on its resting frame.
 */
function useSpotlight(count: number) {
  const ref = useRef<HTMLOListElement>(null)
  const [reduced] = useState(prefersReducedMotion)
  const [visible, setVisible] = useState(false)
  const [play, setPlay] = useState({ index: 0, run: 0 })

  useEffect(() => {
    const el = ref.current
    if (!el || reduced) return
    const io = new IntersectionObserver(([entry]) => {
      setVisible(entry.isIntersecting)
      if (!entry.isIntersecting) setPlay(p => ({ index: 0, run: p.run + 1 }))
    }, { threshold: 0.4 })
    io.observe(el)
    return () => io.disconnect()
  }, [reduced])

  // Keyed on run, so picking a scene by hand restarts the timer from it.
  useEffect(() => {
    if (!visible || reduced) return
    const id = setTimeout(() => setPlay(p => ({ index: (p.index + 1) % count, run: p.run + 1 })), SCENE_MS)
    return () => clearTimeout(id)
  }, [visible, reduced, play.run, count])

  return {
    ref,
    playing: reduced || !visible ? null : play.index,
    run: play.run,
    pick: (index: number) => setPlay(p => ({ index, run: p.run + 1 })),
  }
}

export function Explainer() {
  const { currentPool } = useAccelerator()
  const live = useLive()
  const { ref: scenesRef, playing: playingIndex, run, pick } = useSpotlight(SCENES.length)

  return (
    <section className="panel explainer">
      <div className="panel-head">
        <h2>How this works</h2>
        {contractExplorerUrl && (
          <a className="contract-link" href={contractExplorerUrl} target="_blank" rel="noreferrer">
            <span className="contract-link-label">Contract</span>
            {ACCELERATOR_ADDRESS.slice(0, 6)}…{ACCELERATOR_ADDRESS.slice(-4)} ↗
          </a>
        )}
      </div>

      <ol className={`scenes${playingIndex !== null ? ' is-sequenced' : ''}`} ref={scenesRef}>
        {SCENES.map(({ key, Art, title, body, fact }, i) => {
          const playing = playingIndex === i
          const line = fact(live, currentPool !== null)
          return (
            <li
              key={key}
              className={`scene${playing ? ' is-playing' : ''}`}
              onClick={() => pick(i)}
            >
              {/* Remounted each time it takes the spotlight, so it plays from the top. */}
              <div className="scene-art" key={playing ? `run-${run}` : 'rest'}>
                <Art live={live} />
                {playing && <span className="scene-progress" />}
              </div>
              {line && <div className="scene-fact">{line}</div>}
              <div className="scene-step">{String(i + 1).padStart(2, '0')}</div>
              <h3 className="scene-title">{title(live)}</h3>
              <p className="scene-body">{body(live)}</p>
            </li>
          )
        })}
      </ol>

      <div className="refund-line">
        <svg viewBox="0 0 28 28" className="refund-svg" aria-hidden="true">
          <Glyph x={4} y={8} size={20} className="sc-glyph" />
          <g className="sc-refund-drops">
            <circle cx="10" cy="10" r="1.8" />
            <circle cx="18" cy="10" r="1.8" />
          </g>
        </svg>
        <p>
          <strong>Not funded in 72 hours?</strong> Anyone can settle the pool, and every
          deposit comes back whole. No fee.
        </p>
      </div>

      <details className="rules-more">
        <summary>All the rules</summary>
        <dl className="rules">
          {RULES.map(rule => (
            <div className="rule" key={rule.title}>
              <dt className="rule-title">{rule.title}</dt>
              <dd className="rule-body">{rule.body}</dd>
            </div>
          ))}
        </dl>
      </details>

      {contractExplorerUrl && (
        <p className="rules-foot">
          All of this is enforced by the contract, not by us.{' '}
          <a href={contractExplorerUrl} target="_blank" rel="noreferrer">
            Read it yourself ›
          </a>
        </p>
      )}
    </section>
  )
}

import { useEffect, useId, useRef, useState, type CSSProperties } from 'react'
import { ACCELERATOR_ADDRESS, contractExplorerUrl } from '../data/chain'
import { CHECKS_PATH } from '../checksPath'

/**
 * How this works.
 *
 * Four scenes carry the mechanism — pool, buy, merge, claim — so the page can
 * be understood without reading. They draw one fixed example rather than the
 * live pool, deliberately: the pool card above already reports the live
 * numbers, and an explainer fed live data goes wrong at the edges (an empty
 * pool had it splitting $BLKCHK among depositors who did not exist).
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


/* Colours from Source/EightyColors.sol, so the checks drawn here are ones the
 * contract could actually render. */
const PALETTE = ['#E84AA9', '#F2A93C', '#5FCD8C', '#4576D0', '#FF7F8E', '#F9DA4D', '#6C31D7', '#3EB8A1']

/** How long each scene holds the spotlight. Matches --beat in index.css. */
const SCENE_MS = 4500

/**
 * The example every scene draws: a pool 72% of the way to its target with
 * most of its window left, a bag of eight checks merging into #412 (the lowest
 * id, which is the one that survives), and three depositors.
 */
const EXAMPLE = {
  raised: 0.72,
  windowLeft: 0.6,
  inputs: [412, 530, 871, 1104, 1873, 2210, 3056, 3391],
  output: { id: 412, color: PALETTE[2] },
  shares: [
    { frac: 0.45, you: false },
    { frac: 0.3, you: true },
    { frac: 0.25, you: false },
  ],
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

/** 01 — deposits fall in, the check fills, the 72h clock runs down. */
function PoolScene() {
  const clip = useId()
  const C = 2 * Math.PI * 36
  return (
    <svg
      viewBox="0 0 160 100"
      className="scene-svg"
      aria-hidden="true"
      style={vars({ '--level': EXAMPLE.raised, '--ring-off': C * (1 - EXAMPLE.windowLeft), '--c': C })}
    >
      <defs>
        <clipPath id={clip}><Glyph x={58} y={36} size={44} /></clipPath>
      </defs>
      <circle cx="80" cy="58" r="36" className="sc-ring" />
      <circle cx="80" cy="58" r="36" className="sc-ring-run" strokeDasharray={C} transform="rotate(-90 80 58)" />
      <text x="124" y="24" className="sc-label">72h</text>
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

/* The bar spans 0–125% of the target, so the target sits at 80% of it. */
const BAR_X = 16
const BAR_W = 128
const TARGET_AT = 0.8

/** 02 — raised climbs while the target wanders, meets it, and it buys. */
function BuyScene() {
  const targetX = BAR_X + BAR_W * TARGET_AT
  return (
    <svg viewBox="0 0 160 100" className="scene-svg" aria-hidden="true" style={vars({ '--raised-w': TARGET_AT })}>
      <rect x={BAR_X} y="54" width={BAR_W} height="8" className="sc-track" />
      <rect x={BAR_X} y="54" width={BAR_W} height="8" className="sc-fill sc-buy-fill" />
      <g className="sc-target">
        <line x1={targetX} y1="44" x2={targetX} y2="70" />
        <text x={targetX} y="82" className="sc-label" textAnchor="middle">target</text>
      </g>
      <text x={BAR_X} y="46" className="sc-label">raised</text>
      <g className="sc-bought">
        <Glyph x={targetX - 10} y={12} size={20} fill={EXAMPLE.output.color} />
      </g>
    </svg>
  )
}

/** 03 — the bag converges on one check; the lowest id is the one left. */
function MergeScene() {
  const cols = 4
  const size = 12
  const gap = 20
  const startX = 80 - ((cols - 1) * gap + size) / 2
  return (
    <svg viewBox="0 0 160 100" className="scene-svg" aria-hidden="true">
      {EXAMPLE.inputs.map((id, i) => {
        const x = startX + (i % cols) * gap
        const y = 16 + Math.floor(i / cols) * gap
        return (
          <g
            key={id}
            className="sc-input"
            style={vars({ '--dx': `${80 - (x + size / 2)}px`, '--dy': `${38 - (y + size / 2)}px` })}
          >
            <Glyph x={x} y={y} size={size} fill={PALETTE[i % PALETTE.length]} />
          </g>
        )
      })}
      <g className="sc-merged">
        <Glyph x={66} y={24} size={28} fill={EXAMPLE.output.color} />
        <text x="80" y="68" className="sc-label sc-label-strong" textAnchor="middle">#{EXAMPLE.output.id}</text>
      </g>
    </svg>
  )
}

/** 04 — the single drops into Black Check, and $BLKCHK splits by share. */
function ClaimScene() {
  const W = 112
  const segments = EXAMPLE.shares.map((sh, i) => ({
    ...sh,
    i,
    x: 24 + W * EXAMPLE.shares.slice(0, i).reduce((n, prev) => n + prev.frac, 0),
    w: W * sh.frac - 2,
  }))
  const mine = segments.find(sg => sg.you)
  return (
    <svg viewBox="0 0 160 100" className="scene-svg" aria-hidden="true">
      <g className="sc-drop-in">
        <Glyph x={71} y={0} size={18} fill={EXAMPLE.output.color} />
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

const SCENES = [
  {
    key: 'pool',
    Art: PoolScene,
    title: 'Everyone chips in',
    body: 'The first deposit starts a 72-hour clock. Put in any amount; your share is your slice of the pool.',
  },
  {
    key: 'buy',
    Art: BuyScene,
    title: 'It buys itself',
    body: 'The target is the cheapest route to one single check, and it moves with the market. Once the pool covers it, it buys. Nobody presses a button.',
  },
  {
    key: 'merge',
    Art: MergeScene,
    title: 'Merged down to one',
    body: 'If smaller checks are cheaper, it buys those and merges them in the same transaction. The lowest token id survives, so the result is known in advance.',
  },
  {
    key: 'claim',
    Art: ClaimScene,
    title: 'You claim $BLKCHK',
    body: 'The single goes into Black Check, which mints $BLKCHK. You claim your share of the mint, after a 1% fee, along with your share of any ETH the pool did not spend.',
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
        {SCENES.map(({ key, Art, title, body }, i) => {
          const playing = playingIndex === i
          return (
            <li
              key={key}
              className={`scene${playing ? ' is-playing' : ''}`}
              onClick={() => pick(i)}
            >
              {/* Remounted each time it takes the spotlight, so it plays from the top. */}
              <div className="scene-art" key={playing ? `run-${run}` : 'rest'}>
                <Art />
                {playing && <span className="scene-progress" />}
              </div>
              <div className="scene-step">{String(i + 1).padStart(2, '0')}</div>
              <h3 className="scene-title">{title}</h3>
              <p className="scene-body">{body}</p>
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

// Imported by subpath, not the barrel: the barrel constructs a Supabase
// client at module scope, which drags the whole SDK into this bundle once
// the env vars are set (200KB → 418KB) for a page that never calls it.
import { Footer } from '@checks-wiki/shared/Footer'
import { CheckDefs } from './CheckGlyph'
import { Navbar } from './Navbar'
import { ART_CLIPS, AcceleratorArt, CalculatorArt, PermutationArt } from './toolArt'
import { useCuratedRenders, type CuratedState } from './useCuratedRenders'
import { useLivePrices, type LivePrices } from './useLivePrices'
import { useState } from 'react'
import type { ReactNode } from 'react'

interface Tool {
  id: 'calc' | 'explore' | 'accelerator'
  name: string
  description: string
  href: string | null
  /** What the row points at — the subdomain, or the reason there isn't one. */
  label: string
  status: 'live' | 'coming-soon'
}

const TOOLS: Tool[] = [
  {
    id: 'calc',
    name: 'Single Check Calculator',
    description: 'Find the cheapest path to a single check. Compare buying vs composing in real time.',
    href: 'https://calc.checks.wiki',
    label: 'calc ›',
    status: 'live',
  },
  {
    id: 'explore',
    name: 'Permutation Browser',
    description: 'Explore every valid composition. See the exact outcome before burning.',
    href: 'https://explore.checks.wiki',
    label: 'explore ›',
    status: 'live',
  },
  {
    id: 'accelerator',
    name: 'Black Check Accelerator',
    description:
      'Pool ETH with anyone to buy and compose a single check. Join from 0.05 ETH instead of owning eighty.',
    href: 'https://blkchk.checks.wiki',
    label: 'blkchk ›',
    status: 'live',
  },
]

/* Two of the three figures take live data now, so art is looked up by id here
 * rather than stored on TOOLS — that keeps TOOLS a plain, serialisable list. */
interface ArtContext {
  prices: LivePrices
  curated: CuratedState
  engaged: Tool['id'] | null
}

const ART: Record<Tool['id'], (ctx: ArtContext) => ReactNode> = {
  calc: ({ prices }) => <CalculatorArt prices={prices} />,
  explore: ({ curated, engaged }) => (
    <PermutationArt
      renders={curated.renders}
      loading={curated.loading}
      active={engaged === 'explore'}
    />
  ),
  accelerator: () => <AcceleratorArt />,
}

/**
 * The live snapshot, said out loud. The figure already carries the comparison
 * as a shape — a balance tipping — so repeating it here as two labelled numbers
 * made the reader do the subtraction themselves. This states the verdict, the
 * absolute gap and the multiple, which is the whole of what the calculator
 * answers.
 *
 * The direction is named in words, not just in colour, so it survives for
 * anyone who can't see the accent.
 */
function LivePriceLine({ prices }: { prices: LivePrices }) {
  const { buy, build, verdict } = prices
  if (buy === null || build === null || verdict === null) return null

  const gap = Math.abs(buy - build)
  const ratio = Math.max(buy, build) / Math.min(buy, build)

  /* Both routes within half a percent of each other: there's no advice to give,
   * and "a 1.00× gap" would be a strange way to say so. */
  if (ratio < 1.005) {
    return <span className="row-live">Buying and composing cost about the same right now.</span>
  }

  /* Not "from four". The optimal combination is whatever the knapsack picked —
   * 46 tokens the day this was written — and "four" was borrowed from the
   * Permutation Browser, which is a different tool with a different mechanic.
   * The exact count is only in the snapshot's 3.9KB token list, which is a poor
   * trade for one number on this page, so the sentence stays true without it. */
  const subject = verdict === 'buy' ? 'Buying one outright' : 'Composing from smaller checks'

  return (
    <span className="row-live">
      <b>{subject}</b> is cheaper right now — {gap.toFixed(3)} ETH less, a {ratio.toFixed(2)}× gap.
    </span>
  )
}

export default function App() {
  const prices = useLivePrices()
  const curated = useCuratedRenders()

  /* Which row is engaged, tracked here rather than in CSS because one figure
   * (the permutation stack) animates from React state. Focus counts as
   * engagement too — the rows are links, and a keyboard user tabbing through
   * them should see the same thing a pointer user does. */
  const [engaged, setEngaged] = useState<Tool['id'] | null>(null)

  return (
    <div className="landing">
      <CheckDefs clips={ART_CLIPS} />
      <Navbar />

      <main className="landing-page">
        <h1 className="landing-title">A workbench for Checks VV</h1>
        <p className="landing-sub">
          Tools for pricing, composing, and chasing the rarest pieces on-chain.
        </p>

        <dl className="landing-facts">
          <div className="fact">
            <dt>WHAT</dt>
            <dd>80 checks. Drawn on-chain. By Visualize Value.</dd>
          </div>
          <div className="fact">
            <dt>HOW</dt>
            <dd>Burn two checks. The survivor retains half the checks. Repeat until one remains.</dd>
          </div>
          <div className="fact">
            <dt>WHY</dt>
            <dd>
              <b>64 single checks</b> → <b>1 Black Check</b>. Only three will ever exist.
            </dd>
          </div>
          <div className="fact">
            <dt>HERE</dt>
            <dd>Tools for pricing it, seeing it, and chasing it.</dd>
          </div>
        </dl>

        <div className="landing-table">
          <div className="table-head">
            <span>TOOL</span>
          </div>

          {TOOLS.map(tool => {
            const soon = tool.status === 'coming-soon'

            /* An unreleased tool names itself but won't say what it does: the
             * description goes out of focus and the rest of the row stays sharp.
             *
             * user-select is off in CSS because blurred text is still real text
             * underneath, and inviting a drag-select would give away what the
             * blur is for. */
            const body = (
              <>
                {ART[tool.id]({ prices, curated, engaged })}
                <span className="row-body">
                  <span className="row-name">{tool.name}</span>
                  <span className="row-desc">{tool.description}</span>
                  {tool.id === 'calc' && <LivePriceLine prices={prices} />}
                </span>
                <span className="row-status">{tool.label}</span>
              </>
            )

            return soon ? (
              <div key={tool.id} className="row row-soon" aria-disabled="true">
                {body}
              </div>
            ) : (
              <a
                key={tool.id}
                className="row"
                href={tool.href ?? undefined}
                onMouseEnter={() => setEngaged(tool.id)}
                onMouseLeave={() => setEngaged(cur => (cur === tool.id ? null : cur))}
                onFocus={() => setEngaged(tool.id)}
                onBlur={() => setEngaged(cur => (cur === tool.id ? null : cur))}
              >
                {body}
              </a>
            )
          })}
        </div>
      </main>

      <Footer />
    </div>
  )
}

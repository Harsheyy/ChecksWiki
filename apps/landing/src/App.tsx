// Imported by subpath, not the barrel: the barrel constructs a Supabase
// client at module scope, which drags the whole SDK into this bundle once
// the env vars are set (200KB → 418KB) for a page that never calls it.
import { Footer } from '@checks-wiki/shared/Footer'
import { CheckDefs } from './CheckGlyph'
import { Navbar } from './Navbar'
import { ART_CLIPS, AcceleratorArt, CalculatorArt, PermutationArt } from './toolArt'
import { formatEth, useLivePrices, type LivePrices } from './useLivePrices'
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
    description: 'Buy one outright, or build one from cheaper parts. Priced hourly.',
    href: 'https://calc.checks.wiki',
    label: 'calc ›',
    status: 'live',
  },
  {
    id: 'explore',
    name: 'Permutation Browser',
    description: 'Every composite four checks can make, rendered before you buy.',
    href: 'https://explore.checks.wiki',
    label: 'explore ›',
    status: 'live',
  },
  {
    id: 'accelerator',
    name: 'Black Check Accelerator',
    description: 'Pool for a single check and earn $BLKCHK.',
    href: null,
    label: 'SOON',
    status: 'coming-soon',
  },
]

/* Only the calculator's figure takes data, so art is looked up by id here
 * rather than stored on TOOLS — that keeps TOOLS a plain, serialisable list. */
const ART: Record<Tool['id'], (prices: LivePrices) => ReactNode> = {
  calc: prices => <CalculatorArt prices={prices} />,
  explore: () => <PermutationArt />,
  accelerator: () => <AcceleratorArt />,
}

/**
 * The live snapshot, as text rather than as labels inside the figure — at the
 * size the art renders, 8px SVG type came out around 4px on screen. Here it can
 * be read, selected and scaled, and the cheaper side is named in words instead
 * of relying on colour alone.
 */
function LivePriceLine({ prices }: { prices: LivePrices }) {
  const { buy, build, verdict } = prices
  if (buy === null || build === null) return null

  return (
    <span className="row-live">
      <span className={verdict === 'buy' ? 'is-cheaper' : undefined}>
        BUY {formatEth(buy)}
        {verdict === 'buy' && <em>cheaper</em>}
      </span>
      <span className={verdict === 'build' ? 'is-cheaper' : undefined}>
        COMPOSE {formatEth(build)}
        {verdict === 'build' && <em>cheaper</em>}
      </span>
    </span>
  )
}

export default function App() {
  const prices = useLivePrices()

  return (
    <div className="landing">
      <CheckDefs clips={ART_CLIPS} />
      <Navbar />

      <main className="landing-page">
        <h1 className="landing-title">A workbench for Checks VV</h1>

        <dl className="landing-facts">
          <div className="fact">
            <dt>WHAT</dt>
            <dd>80 checks, drawn on-chain, by Visualize Value.</dd>
          </div>
          <div className="fact">
            <dt>HOW</dt>
            <dd>Merge two tokens: one burns, the survivor keeps half its checks until only 1 is left.</dd>
          </div>
          <div className="fact">
            <dt>WHY</dt>
            <dd>
              Sacrifice <b>64 single checks</b> to compose the Black Check.
            </dd>
          </div>
          <div className="fact">
            <dt>HERE</dt>
            <dd>Tools built for pricing it, seeing it, and chasing it.</dd>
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
                {ART[tool.id](prices)}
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
              <a key={tool.id} className="row" href={tool.href ?? undefined}>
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

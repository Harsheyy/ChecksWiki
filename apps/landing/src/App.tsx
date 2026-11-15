// Imported by subpath, not the barrel: the barrel constructs a Supabase
// client at module scope, which drags the whole SDK into this bundle once
// the env vars are set (200KB → 418KB) for a page that never calls it.
import { Footer } from '@checks-wiki/shared/Footer'
import { CheckDefs } from './CheckGlyph'
import { Navbar } from './Navbar'
import { AcceleratorArt, CalculatorArt, PermutationArt } from './toolArt'
import { ART_CLIPS } from './toolArtClips'
import { useCuratedRenders, type CuratedState } from './useCuratedRenders'
import { useLivePrices, type LivePrices } from './useLivePrices'
import { useState } from 'react'
import type { ReactNode } from 'react'
import { useConnectedAddress } from '@checks-wiki/shared/wallet/address'
import { useWalletPath } from '@checks-wiki/shared/data/useWalletPath'
import { CuratedBoard } from './Curated'
import { WalletStrip } from './WalletStrip'
import { pathSentence } from './stripContent'
import { BlackCheckCard } from './BlackCheckCard'
import { CollectionLinks } from './CollectionLinks'
import { CopyButton } from './mcp/CopyButton'
import { PAID_URL } from './mcp/recordings'

interface Tool {
  id: 'calc' | 'explore' | 'accelerator' | 'mcp'
  name: string
  /** The question the tool answers, in the reader's words. */
  answers: string
  description: string
  /** Who reaches for it, and when. */
  usefulWhen: string
  href: string
  label: string
}

const TOOLS: Tool[] = [
  {
    id: 'calc',
    name: 'Single Check Calculator',
    answers: "What's the cheapest way to own a single check?",
    description:
      'Compares the cheapest listed single against the cheapest set of smaller checks that merge into one, hourly, token by token. Connect a wallet and it plans the rest of yours.',
    usefulWhen: 'Before you buy or burn anything toward a single.',
    href: '/calc',
    label: 'calc ›',
  },
  {
    id: 'explore',
    name: 'Permutation Browser',
    answers: 'What will these four checks become if I merge them?',
    description:
      'Every valid composite from Token Works and fully listed OpenSea checks, rendered before anything burns. Search by traits, or open a curated recipe.',
    usefulWhen: "When you're chasing a look — a colour band, a gradient — and want the exact recipe and its price.",
    href: '/explore',
    label: 'explore ›',
  },
  {
    id: 'accelerator',
    name: 'Black Check Accelerator',
    answers: 'How do I get a piece of a Black Check without owning 64 singles?',
    description:
      'Pool ETH with anyone to buy and compose a single check into the Black Check contract. Join from 0.05 ETH instead of owning eighty.',
    usefulWhen: 'When a single is out of reach alone.',
    href: '/blkchk',
    label: 'blkchk ›',
  },
  {
    id: 'mcp',
    name: 'Checks Wiki for your AI',
    answers: 'Can I just ask?',
    description:
      'All of the above as an MCP server. Add it to Claude, Cursor or any MCP client and ask in plain English — pricing, curated composites, patterns by shape and colour.',
    usefulWhen: 'When you live in an assistant, or want an agent to watch the market for you.',
    href: '/mcp',
    label: 'mcp ›',
  },
]

/* Two of the three figures take live data now, so art is looked up by id here
 * rather than stored on TOOLS — that keeps TOOLS a plain, serialisable list. */
interface ArtContext {
  prices: LivePrices
  curated: CuratedState
  engaged: Tool['id'] | null
}

function McpArt() {
  return (
    <span className="row-art mcp-art" aria-hidden="true">
      <span className="mcp-art-caret">›_</span>
    </span>
  )
}

const ART: Record<Tool['id'], (ctx: ArtContext) => ReactNode> = {
  mcp: () => <McpArt />,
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

const INSTALL = `claude mcp add --transport http checks-wiki ${PAID_URL}`

function McpInstall() {
  return (
    <span className="row-install">
      <code>{INSTALL}</code>
      <CopyButton text={INSTALL} />
    </span>
  )
}

export default function App() {
  const prices = useLivePrices()
  const curated = useCuratedRenders()
  const address = useConnectedAddress()
  const { path, error: pathError } = useWalletPath(address)

  /* Which row is engaged, tracked here rather than in CSS because one figure
   * (the permutation stack) animates from React state. Focus counts as
   * engagement too. */
  const [engaged, setEngaged] = useState<Tool['id'] | null>(null)

  function live(tool: Tool): ReactNode {
    if (tool.id === 'calc') {
      return (
        <>
          <LivePriceLine prices={prices} />
          {path && <span className="row-live row-live--you">{pathSentence(path)}</span>}
        </>
      )
    }
    if (tool.id === 'accelerator') return <BlackCheckCard cheapestSingle={prices.buy} />
    if (tool.id === 'mcp') {
      return <McpInstall />
    }
    return null
  }

  const title = (
    <>
      <h1 className="landing-title">A workbench for Checks VV</h1>
      <p className="landing-sub">Tools for pricing, composing, and chasing the rarest pieces on-chain.</p>
    </>
  )

  const facts = (
    <dl className="landing-facts">
      <div className="fact"><dt>WHAT</dt><dd>80 checks. Drawn on-chain. By Visualize Value.</dd></div>
      <div className="fact"><dt>HOW</dt><dd>Burn two checks. The survivor retains half the checks. Repeat until one remains.</dd></div>
      <div className="fact"><dt>WHY</dt><dd><b>64 single checks</b> → <b>1 Black Check</b>. Only three will ever exist.</dd></div>
      <div className="fact"><dt>HERE</dt><dd>Tools for pricing it, seeing it, and chasing it.</dd></div>
    </dl>
  )

  const wallet = address ? <WalletStrip address={address} path={path} pathError={!!pathError} /> : null

  function engage(tool: Tool) {
    return {
      onMouseEnter: () => setEngaged(tool.id),
      onMouseLeave: () => setEngaged(cur => (cur === tool.id ? null : cur)),
      onFocus: () => setEngaged(tool.id),
      onBlur: () => setEngaged(cur => (cur === tool.id ? null : cur)),
    }
  }

  const table = (
    <div className="landing-table">
      <div className="table-head"><span>TOOL</span></div>
      {TOOLS.map(tool => (
        <section key={tool.id} className={`row row--${tool.id}`} aria-labelledby={`tool-${tool.id}`} {...engage(tool)}>
          <a className="row-art-link" href={tool.href} tabIndex={-1} aria-hidden="true">
            {ART[tool.id]({ prices, curated, engaged })}
          </a>
          <span className="row-body">
            <a className="row-name" id={`tool-${tool.id}`} href={tool.href}>{tool.name}</a>
            <span className="row-answers">{tool.answers}</span>
            <span className="row-desc">{tool.description}</span>
            <span className="row-when"><b>Useful</b> {tool.usefulWhen.charAt(0).toLowerCase() + tool.usefulWhen.slice(1)}</span>
            <span className="row-live-area">{live(tool)}</span>
          </span>
          <a className="row-status" href={tool.href} tabIndex={-1} aria-hidden="true">{tool.label}</a>
        </section>
      ))}
    </div>
  )

  return (
    <div className="landing landing--c">
      <CheckDefs clips={ART_CLIPS} />
      <Navbar />

      <main className="landing-page landing-page--wide">
        <div className="rail">
          <aside className="rail-side">
            {title}
            {facts}
            {wallet}
            <CollectionLinks />
          </aside>
          <div className="rail-main">
            {table}
            <CuratedBoard curated={curated} count={6} />
          </div>
        </div>
      </main>

      <Footer />
    </div>
  )
}

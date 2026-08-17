// apps/works/src/components/MintPreview.tsx
//
// TEMPORARY dev-only harness for MintModal. A real mint costs real ETH on
// mainnet and its pending state lasts a minute at most, so none of the four
// phases could otherwise be looked at long enough to design them — and the
// success state could not be reached at all without buying a recipe.
//
// The art is a REAL composite, not a stand-in: this pulls an actual recipe row
// from tokenworks_permutations, loads the four leaf check_structs, and runs the
// exact pipeline usePermutationsDB.computeAllNodes uses in production
// (simulateCompositeJS x2 -> computeL2 -> buildL2RenderMap -> generateSVGJS).
// A hand-drawn approximation would make the one thing this harness exists to
// review — what the user sees before they spend money — the one thing it got
// wrong. If the fetch fails it says so rather than falling back to fake art.
//
// Mounted only under import.meta.env.DEV from main.tsx; Vite strips the branch
// (and this module) from the production bundle. Its styles are inline for the
// same reason — rules in index.css would ship even though the component does
// not, since Vite can't tree-shake a stylesheet.
import { useEffect, useState } from 'react'
import { supabase } from '@checks-wiki/shared'
import { MintModal, type MintPhase } from './MintModal'
import type { MarketFulfillment } from '../useMarketFulfillment'
import { simulateCompositeJS, computeL2, buildL2RenderMap, generateSVGJS } from '../checksArtJS'
import { fromJSON, type CheckStructJSON } from '../usePermutationsDB'

interface Scenario {
  label: string
  phase: MintPhase
  txHash?: `0x${string}`
  error?: string
  balanceWei?: bigint
  /** Present for the OpenSea variant, which reaches the contract through
   *  live Seaport calldata instead of an on-chain quote. */
  market?: MarketFulfillment
}

// Stand-in for what the market-fulfillment edge function returns. The bytes
// are truncated — nothing here is sent anywhere, and Confirm is inert in
// preview — but the shape matches so the modal renders the real market path.
const FAKE_MARKET: MarketFulfillment = {
  fetching: false,
  error: '',
  seaport: '0x0000000000000068F116a894984e2DB1123eB395',
  calls: ['0x00000000', '0x00000000', '0x00000000', '0x00000000'],
  values: [
    154_790_000_000_000_000n,
    155_800_000_000_000_000n,
    198_000_000_000_000_000n,
    240_000_000_000_000_000n,
  ],
  tokenCostWei: 748_590_000_000_000_000n,
  retry: () => {},
}

const TX = '0xa41f9c3b7e2d4a8f1c05b6e9d3427af8c1029b5e6d4f3a2c8b7091e5d6c3a49c2' as const

const RICH = 1_203_000_000_000_000_000n
// 0.412 ETH of tokens + the contract's flat 0.005 fee.
const TOKEN_COST = 412_000_000_000_000_000n
const FEE = 5_000_000_000_000_000n
const TOTAL = TOKEN_COST + FEE

const SCENARIOS: Scenario[] = [
  { label: 'Review', phase: 'review', balanceWei: RICH },
  { label: 'Review — insufficient balance', phase: 'review', balanceWei: 100_000_000_000_000_000n },
  { label: 'Review — after a revert', phase: 'review', balanceWei: RICH, error: 'Execution reverted: token no longer listed.' },
  { label: 'Signing', phase: 'signing', balanceWei: RICH },
  { label: 'Mining', phase: 'mining', txHash: TX, balanceWei: RICH },
  { label: 'Success + confetti', phase: 'success', txHash: TX, balanceWei: RICH },

  // ── OpenSea variant ──────────────────────────────────────────────────────
  {
    label: 'OpenSea — checking listings',
    phase: 'preparing',
    balanceWei: RICH,
    market: { ...FAKE_MARKET, fetching: true },
  },
  {
    label: 'OpenSea — review',
    phase: 'review',
    balanceWei: RICH,
    market: FAKE_MARKET,
  },
  {
    label: 'OpenSea — insufficient balance',
    phase: 'review',
    balanceWei: 100_000_000_000_000_000n,
    market: FAKE_MARKET,
  },
  {
    label: 'OpenSea — a listing sold',
    phase: 'review',
    balanceWei: RICH,
    error: 'No longer listed: #11625',
    market: { ...FAKE_MARKET, error: 'No longer listed: #11625' },
  },
  {
    label: 'OpenSea — success + confetti',
    phase: 'success',
    txHash: TX,
    balanceWei: RICH,
    market: FAKE_MARKET,
  },
]

interface Recipe {
  ids: [string, string, string, string]
  svg: string
}

// Mirrors usePermutationsDB.computeAllNodes' nodeAbcd branch exactly.
function buildComposite(
  structs: Record<number, CheckStructJSON>,
  keeper1: number, burner1: number, keeper2: number, burner2: number,
): string {
  const k1 = fromJSON(structs[keeper1])
  const b1 = fromJSON(structs[burner1])
  const k2 = fromJSON(structs[keeper2])
  const b2 = fromJSON(structs[burner2])

  const l1aStruct = simulateCompositeJS(k1, b1, burner1)
  const l1bStruct = simulateCompositeJS(k2, b2, burner2)
  const abcdStruct = computeL2(l1aStruct, l1bStruct)
  const abcdMap = buildL2RenderMap(l1aStruct, l1bStruct, b1, b2)

  return generateSVGJS(abcdStruct, abcdMap)
}

export function MintPreview() {
  const [index, setIndex] = useState(0)
  // Bumped on every pick so the modal remounts — otherwise re-selecting
  // "Success" wouldn't replay the confetti, which fires once on mount.
  const [nonce, setNonce] = useState(0)
  const [open, setOpen] = useState(true)
  const [recipe, setRecipe] = useState<Recipe | null>(null)
  const [loadError, setLoadError] = useState('')
  const scenario = SCENARIOS[index]

  useEffect(() => {
    let cancelled = false

    async function load() {
      try {
        // Checked inside the async body rather than the effect body: a
        // synchronous setState there triggers the cascading-render lint rule.
        if (!supabase) throw new Error('supabase is not configured — check apps/works/.env')
        const { data: rows, error: rowErr } = await supabase
          .from('tokenworks_permutations')
          .select('keeper_1_id, burner_1_id, keeper_2_id, burner_2_id')
          .limit(1)
        if (rowErr) throw rowErr
        if (!rows?.length) throw new Error('no rows in tokenworks_permutations')

        const row = rows[0] as Record<string, number>
        const ids = [row.keeper_1_id, row.burner_1_id, row.keeper_2_id, row.burner_2_id]

        const { data: checks, error: checkErr } = await supabase
          .from('all_checks')
          .select('token_id, check_struct')
          .in('token_id', ids)
        if (checkErr) throw checkErr

        const structs: Record<number, CheckStructJSON> = {}
        for (const c of (checks ?? []) as { token_id: number; check_struct: CheckStructJSON }[]) {
          structs[c.token_id] = c.check_struct
        }
        const missing = ids.filter(id => !structs[id])
        if (missing.length) throw new Error(`no check_struct for ${missing.join(', ')}`)

        const svg = buildComposite(structs, row.keeper_1_id, row.burner_1_id, row.keeper_2_id, row.burner_2_id)
        if (cancelled) return
        setRecipe({ ids: ids.map(String) as [string, string, string, string], svg })
      } catch (e) {
        if (!cancelled) setLoadError(e instanceof Error ? e.message : String(e))
      }
    }

    load()
    return () => { cancelled = true }
  }, [])

  function pick(i: number) {
    setIndex(i)
    setNonce(n => n + 1)
    setOpen(true)
  }

  const wrapStyle: React.CSSProperties = {
    minHeight: '100vh', padding: '2rem', fontFamily: 'monospace', color: '#ddd',
  }
  const noteStyle: React.CSSProperties = {
    fontSize: '0.78rem', color: '#888', margin: '0 0 1.5rem', lineHeight: 1.6,
  }
  const controlsStyle: React.CSSProperties = {
    display: 'flex', flexWrap: 'wrap', gap: '0.5rem', marginBottom: '1rem',
  }
  function btnStyle(active: boolean): React.CSSProperties {
    return {
      background: active ? '#fff' : '#151515',
      color: active ? '#000' : '#ddd',
      border: `1px solid ${active ? '#fff' : '#2a2a2a'}`,
      borderRadius: 6,
      padding: '0.45rem 0.8rem',
      fontFamily: 'monospace',
      fontSize: '0.75rem',
      cursor: 'pointer',
    }
  }

  return (
    <div style={wrapStyle}>
      <h1 style={{ fontSize: '1rem', margin: '0 0 0.5rem' }}>MintModal preview (dev only)</h1>
      <p style={noteStyle}>
        Every phase of the recipe mint flow. The composite art and token IDs are a real recipe
        from tokenworks_permutations, rendered through the same pipeline production uses — only
        the ETH figures and tx hash are fake, and nothing here touches a wallet or the chain.<br />
        Confirm &amp; Mint and Try again are inert in preview; picking a scenario remounts the
        modal, so "Success" replays the confetti. Reduced motion suppresses the burst entirely.
      </p>

      <div style={controlsStyle}>
        {SCENARIOS.map((s, i) => (
          <button
            key={s.label}
            type="button"
            aria-pressed={i === index && open}
            style={btnStyle(i === index && open)}
            onClick={() => pick(i)}
          >
            {s.label}
          </button>
        ))}
      </div>

      {loadError && (
        <p style={{ color: '#e88', fontSize: '0.78rem' }}>
          Couldn't load a real recipe: {loadError}
        </p>
      )}
      {!recipe && !loadError && (
        <p style={{ color: '#888', fontSize: '0.78rem' }}>Loading a real recipe…</p>
      )}

      {open && recipe && (
        <MintModal
          key={nonce}
          ids={recipe.ids}
          totalCost={scenario.market ? FAKE_MARKET.tokenCostWei! + FEE : TOTAL}
          tokenCost={scenario.market ? FAKE_MARKET.tokenCostWei! : TOKEN_COST}
          fee={FEE}
          abcdSvg={recipe.svg}
          balanceWei={scenario.balanceWei}
          market={scenario.market}
          previewPhase={scenario.phase}
          previewTxHash={scenario.txHash}
          previewError={scenario.error}
          onMinted={() => {}}
          onClose={() => setOpen(false)}
        />
      )}
    </div>
  )
}

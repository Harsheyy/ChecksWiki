import { useEffect, useState } from 'react'
import { supabase, hasSupabase } from '@checks-wiki/shared'
import {
  fromJSON,
  generateSVGJS,
  resolveCheckColors,
  simulateCompositeJS,
  type CheckStruct,
  type CheckStructJSON,
} from '@checks-wiki/shared/checksArt'
import type { ComposeStep } from './compose'

/**
 * The check the pool will actually produce, rendered before it is bought.
 *
 * This is the payoff of the deterministic ladder. `_compositeGenes` is
 * keccak(keeper.seed, burner.seed) with no block data, and the ladder pins
 * which token keeps and which burns at every rung — so running the same
 * simulation the contract will run gives the exact artwork, colours and all.
 *
 * Showing the surviving token's CURRENT art instead would be wrong in a way
 * that looks right: #526 is a 40-check today and renders as one, but the pool
 * turns it into a single. Every merge changes its colour band.
 */
export interface PredictedCheck {
  svg: string | null
  /** The produced single's colour, '#rrggbb', for drawing it as one glyph. */
  color: string | null
  /** Each input token's first colour as it is today, for drawing the bag. */
  inputColors: Map<number, string>
  loading: boolean
  /** Set when the source data is incomplete, so the UI can say so. */
  unavailable: boolean
}

const structCache = new Map<number, CheckStruct>()

const EMPTY: PredictedCheck = { svg: null, color: null, inputColors: new Map(), loading: true, unavailable: false }
const UNAVAILABLE: PredictedCheck = { ...EMPTY, loading: false, unavailable: true }

/** A token's first colour as it renders today. An empty virtual map, as the
 * landing page does: a stored token's own bands are what it shows. */
function firstColor(check: CheckStruct): string {
  return `#${resolveCheckColors(check, new Map()).checkColors[0]}`
}

async function fetchStructs(tokenIds: number[]): Promise<Map<number, CheckStruct>> {
  const missing = tokenIds.filter(id => !structCache.has(id))
  if (missing.length > 0 && hasSupabase() && supabase) {
    const { data } = await supabase
      .from('all_checks')
      .select('token_id, check_struct')
      .in('token_id', missing)

    for (const row of (data ?? []) as { token_id: number; check_struct: CheckStructJSON | null }[]) {
      if (row.check_struct) structCache.set(row.token_id, fromJSON(row.check_struct))
    }
  }
  return structCache
}

export function usePredictedCheck(steps: ComposeStep[], finalTokenId: number | null): PredictedCheck {
  const [state, setState] = useState<PredictedCheck>(EMPTY)
  const key = `${finalTokenId}:${steps.map(s => s.pairs.map(p => p.join('-')).join(',')).join('|')}`

  useEffect(() => {
    let cancelled = false

    async function run() {
      if (finalTokenId === null) {
        if (!cancelled) setState(UNAVAILABLE)
        return
      }

      const ids = [...new Set([finalTokenId, ...steps.flatMap(s => s.pairs.flat())])]
      const structs = await fetchStructs(ids)
      if (cancelled) return

      // Every token in the ladder must be known: a missing burner changes the
      // genes of everything above it, so a partial simulation would render a
      // check the pool will not produce. Better to show nothing.
      const missing = ids.filter(id => !structs.has(id))
      if (missing.length > 0) {
        setState(UNAVAILABLE)
        return
      }

      // Walk the ladder exactly as the contract will: rung by rung, lower id
      // keeps, higher burns, keeper carried up.
      const live = new Map<number, CheckStruct>(ids.map(id => [id, structs.get(id)!]))
      const inputColors = new Map(ids.map(id => [id, firstColor(structs.get(id)!)]))
      const virtualMap = new Map<number, CheckStruct>()

      try {
        for (const step of steps) {
          for (const [keepId, burnId] of step.pairs) {
            const keeper = live.get(keepId)
            const burner = live.get(burnId)
            if (!keeper || !burner) throw new Error('ladder references an unknown token')
            // The burner's id is recorded in the keeper's composites, and the
            // renderer resolves colours by walking those — so it has to be
            // findable afterwards.
            virtualMap.set(burnId, burner)
            live.set(keepId, simulateCompositeJS(keeper, burner, burnId))
            live.delete(burnId)
          }
        }

        const result = live.get(finalTokenId)
        if (!result) throw new Error('the ladder did not end on the expected token')
        // Full 680x680 viewBox, grid included: a single check cropped to its
        // own glyph loses the frame that makes it read as a Check at all.
        setState({
          svg: generateSVGJS(result, virtualMap),
          color: `#${resolveCheckColors(result, virtualMap).checkColors[0]}`,
          inputColors,
          loading: false,
          unavailable: false,
        })
      } catch {
        setState(UNAVAILABLE)
      }
    }

    void run()
    return () => { cancelled = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])

  return state
}

/**
 * One existing token's colour, for a single the pool buys outright: there is
 * no ladder to simulate, so its stored struct is the answer.
 */
export function useCheckColor(tokenId: number | null): string | null {
  const [color, setColor] = useState<{ id: number; hex: string } | null>(null)

  useEffect(() => {
    if (tokenId === null) return
    let cancelled = false
    void fetchStructs([tokenId]).then(structs => {
      const check = structs.get(tokenId)
      if (!cancelled && check) setColor({ id: tokenId, hex: firstColor(check) })
    })
    return () => { cancelled = true }
  }, [tokenId])

  // Keyed by id so a stale colour never shows against a new token.
  return color && color.id === tokenId ? color.hex : null
}

import { useCallback, useState } from 'react'
import { usePublicClient, useWriteContract } from 'wagmi'
import { supabase, hasSupabase } from '@checks-wiki/shared'
import {
  ACCELERATOR_ADDRESS,
  TOKEN_STRATEGY_ADDRESS,
  acceleratorAbi,
  tokenStrategyAbi, targetChainId,} from './chain'
import { describeChainError } from './chainErrors'
import type { AcquisitionPlan } from './types'

/**
 * Running the sweep against the real contract.
 *
 * Three things have to line up in one transaction, none of them derivable
 * on-chain:
 *
 *   - Seaport calldata per OpenSea listing, which OpenSea generates FOR a
 *     named fulfiller. That is the market-fulfillment edge function, and the
 *     accelerator is on its allowlist; data built for anyone else would fill
 *     into their address rather than ours.
 *   - a price per Token Works token, read from the vault at the moment of the
 *     sweep rather than from the quote, since the contract sends exactly what
 *     it is passed.
 *   - the full token id list, so the contract can verify it received what the
 *     plan promised before it starts merging.
 *
 * None of it is trusted: the contract checks ownership of every id after the
 * buys and derives the merge ladder itself. A wrong plan wastes the caller's
 * gas and reverts.
 */

export type SweepPhase = 'idle' | 'quoting' | 'signing' | 'done' | 'error'

export interface SweepState {
  phase: SweepPhase
  error: string | null
  run: (plan: AcquisitionPlan) => Promise<void>
}

interface FulfillmentResponse {
  calls: `0x${string}`[]
  values: string[]
  error?: string
  tokenIds?: string[]
}

export function useSweep(sourceByTokenId: Map<number, 'opensea' | 'tokenworks'>): SweepState {
  const { writeContractAsync } = useWriteContract()
  const publicClient = usePublicClient()
  const [phase, setPhase] = useState<SweepPhase>('idle')
  const [error, setError] = useState<string | null>(null)

  const run = useCallback(
    async (plan: AcquisitionPlan) => {
      setError(null)
      setPhase('quoting')
      try {
        if (!hasSupabase() || !supabase) throw new Error('Supabase is not configured')
        if (!publicClient) throw new Error('No RPC client')

        const tokenIds = plan.items.flatMap(i => i.tokenIds)
        const openSeaIds = tokenIds.filter(id => sourceByTokenId.get(id) !== 'tokenworks')
        const tokenWorksIds = tokenIds.filter(id => sourceByTokenId.get(id) === 'tokenworks')

        let calls: `0x${string}`[] = []
        let values: bigint[] = []
        if (openSeaIds.length > 0) {
          const { data, error: fnError } = await supabase.functions.invoke<FulfillmentResponse>(
            'market-fulfillment',
            { body: { tokenIds: openSeaIds.map(String), fulfiller: ACCELERATOR_ADDRESS } },
          )
          if (fnError || !data || data.error) {
            // supabase-js leaves `data` null on a non-2xx and reports only
            // "Edge Function returned a non-2xx status code", which hides the
            // function's own explanation — a 403 fulfiller_not_allowed looked
            // identical to a sold-out listing. The body is on the error's
            // Response; read it.
            let body: FulfillmentResponse | null = data ?? null
            if (!body && fnError && 'context' in fnError) {
              try {
                body = await (fnError as { context: Response }).context.json()
              } catch {
                // Not JSON. Fall through to the generic message below.
              }
            }

            // "not_listed" is the ordinary case rather than a failure of ours:
            // a listing sold between the quote and the sweep.
            const detail =
              body?.error === 'not_listed'
                ? `listings gone: ${(body.tokenIds ?? []).join(', ')}`
                : body?.error === 'fulfiller_not_allowed'
                  ? 'this pool is not on the fulfilment allowlist'
                  : body?.error ?? fnError?.message ?? 'fulfillment failed'
            throw new Error(detail)
          }
          calls = data.calls
          values = data.values.map(BigInt)
        }

        const tokenWorksPrices: bigint[] = []
        for (const id of tokenWorksIds) {
          const price = await publicClient.readContract({
            address: TOKEN_STRATEGY_ADDRESS,
            abi: tokenStrategyAbi,
            functionName: 'nftForSale',
            args: [BigInt(id)],
          })
          if (price === 0n) throw new Error(`Token Works #${id} is no longer for sale`)
          tokenWorksPrices.push(price)
        }

        setPhase('signing')
        await writeContractAsync({
          address: ACCELERATOR_ADDRESS,
          abi: acceleratorAbi,
          functionName: 'execute',
          args: [calls, values, tokenWorksIds.map(BigInt), tokenWorksPrices, tokenIds.map(BigInt)],
          chainId: targetChainId,
        })
        setPhase('done')
      } catch (e) {
        // Anything from the wallet or the contract gets translated; the errors
        // thrown above are already sentences and pass through unchanged.
        console.error('sweep failed', e)
        setError(describeChainError(e))
        setPhase('error')
      }
    },
    [publicClient, sourceByTokenId, writeContractAsync],
  )

  return { phase, error, run }
}

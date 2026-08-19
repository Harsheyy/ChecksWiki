import { describe, expect, it } from 'vitest'
import {
  BaseError,
  ContractFunctionExecutionError,
  ContractFunctionRevertedError,
  UserRejectedRequestError,
} from 'viem'
import { describeChainError } from './chainErrors'

/**
 * The point of this module is that nobody ever sees viem's raw message, so
 * these tests are mostly about what is NOT in the output: no "Request
 * Arguments:", no version footer, no stack.
 */

const abi = [
  { type: 'error', name: 'BelowMinimum', inputs: [] },
  { type: 'error', name: 'WindowClosed', inputs: [] },
  { type: 'error', name: 'SomethingNobodyMapped', inputs: [] },
] as const

function revertWith(errorName: string): BaseError {
  const reverted = new ContractFunctionRevertedError({
    abi,
    functionName: 'deposit',
    data: undefined,
  })
  // The decoded name is what the mapping keys off; viem populates it from the
  // revert data, which a hand-built error has no way to carry.
  ;(reverted as unknown as { data?: { errorName: string } }).data = { errorName }
  return new ContractFunctionExecutionError(reverted, {
    abi,
    functionName: 'deposit',
    args: [],
  })
}

describe('describeChainError', () => {
  it('reads a rejection as a decision, not a fault', () => {
    const err = new ContractFunctionExecutionError(new UserRejectedRequestError(new Error('denied')), {
      abi,
      functionName: 'deposit',
      args: [],
    })
    expect(describeChainError(err)).toMatch(/rejected the request/i)
    expect(describeChainError(err)).toMatch(/nothing was sent/i)
  })

  it('translates a contract revert from its own error name', () => {
    expect(describeChainError(revertWith('BelowMinimum'))).toMatch(/minimum first deposit/i)
    expect(describeChainError(revertWith('WindowClosed'))).toMatch(/72-hour window closed/i)
  })

  it('names an unmapped revert rather than inventing a cause', () => {
    const out = describeChainError(revertWith('SomethingNobodyMapped'))
    expect(out).toContain('SomethingNobodyMapped')
  })

  it('catches the failures that never reach the contract', () => {
    const funds = new BaseError('insufficient funds for gas * price + value')
    expect(describeChainError(funds)).toMatch(/not enough eth/i)

    const chain = new BaseError('The current chain of the wallet does not match the target chain')
    expect(describeChainError(chain)).toMatch(/wrong network/i)

    const pending = new BaseError('nonce too low')
    expect(describeChainError(pending)).toMatch(/still pending/i)
  })

  it('never returns viem\'s multi-line dump', () => {
    const noisy = new BaseError('Execution reverted.', {
      details: 'some rpc detail',
      metaMessages: ['Request Arguments:', '  from: 0x…'],
    })
    const out = describeChainError(noisy)
    expect(out).not.toMatch(/Request Arguments|Version: viem/)
    expect(out.split('\n')).toHaveLength(1)
  })

  it('passes a plain Error through, and never throws on a non-error', () => {
    expect(describeChainError(new Error('Supabase is not configured'))).toBe(
      'Supabase is not configured',
    )
    expect(describeChainError('nope')).toMatch(/transaction failed/i)
  })
})

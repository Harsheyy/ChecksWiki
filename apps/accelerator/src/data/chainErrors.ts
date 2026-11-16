import { BaseError, ContractFunctionRevertedError, UserRejectedRequestError } from 'viem'

/**
 * What went wrong, in a sentence someone can act on.
 *
 * A wallet write can fail in a dozen ways and viem reports all of them the same
 * shape: a multi-paragraph message with a `Details:`, a `Request Arguments:`
 * block and a version footer. Rendering that raw is how a rejected signature —
 * the most common outcome of all, and not an error at all — ends up looking
 * like a crash.
 *
 * Two rules here:
 *
 *  - a revert is translated from the contract's own custom error, because the
 *    contract already named every failure precisely and re-describing them in
 *    the UI would let the two drift;
 *  - anything unrecognised keeps its short message rather than being flattened
 *    into "something went wrong", which tells a debugger nothing.
 */

/** Every custom error the accelerator can revert with, in the user's terms. */
const REVERTS: Record<string, string> = {
  WrongState: 'The pool moved on before this landed — reload and check where it is now.',
  WindowClosed: 'The 72-hour window closed before this landed. The pool can be settled instead.',
  WindowStillOpen: 'The window has not closed yet, so the pool cannot be settled.',
  BelowMinimum: 'Below the minimum first deposit. It is fixed by the contract — the card shows the figure.',
  NothingToClaim: 'This wallet has no position in that pool.',
  AlreadyClaimed: 'Already claimed — this pool has nothing further to pay you.',
  Overspend: 'The plan costs more than the pool raised. It will re-quote and try again.',
  CallFailed: 'A purchase in the plan failed — a listing was taken or repriced. The plan re-quotes and tries again.',
  NotOwned: 'A check in the plan did not arrive — a listing was taken first. The plan re-quotes and tries again.',
  LadderStalled: 'The bag did not compose down to a single check, so nothing was spent.',
  MintTooSmall: 'The Black Check contract minted less than a single check is worth, so the sweep was undone.',
  BadTarget: 'The plan named a marketplace the pool does not buy from.',
}

/**
 * Recognisable failures that never reach the contract: the wallet or the node
 * refuses first. Matched on message text because they arrive as RPC errors
 * with provider-specific codes rather than as typed viem errors.
 */
const PREFLIGHT: [RegExp, string][] = [
  [/insufficient funds/i, 'Not enough ETH in this wallet to cover the amount plus gas.'],
  [/chain mismatch|does not match the target chain|unsupported chain/i, 'Wrong network — switch your wallet to the network this pool is on.'],
  [/nonce too low|already known|replacement transaction underpriced/i, 'A transaction from this wallet is still pending. Wait for it to land, then try again.'],
  [/intrinsic gas too low|gas required exceeds/i, 'The wallet could not estimate gas for this transaction — it would likely revert.'],
]

export function describeChainError(err: unknown): string {
  if (err instanceof BaseError) {
    // Rejection first: it is the most common outcome and the least like a fault.
    if (err.walk(e => e instanceof UserRejectedRequestError)) {
      return 'You rejected the request in your wallet. Nothing was sent.'
    }

    const reverted = err.walk(e => e instanceof ContractFunctionRevertedError)
    if (reverted instanceof ContractFunctionRevertedError) {
      const name = reverted.data?.errorName
      if (name && REVERTS[name]) return REVERTS[name]
      if (reverted.reason) return reverted.reason
      if (name) return `The contract refused this: ${name}.`
    }

    for (const [pattern, message] of PREFLIGHT) {
      if (pattern.test(err.message)) return message
    }

    // shortMessage is viem's one-line summary — the long one is a debugging
    // dump, and it is what the console already has.
    return err.shortMessage || err.message.split('\n')[0]
  }

  if (err instanceof Error) return err.message
  return 'The transaction failed.'
}

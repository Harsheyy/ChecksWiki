import { useAccelerator } from '../data/useAccelerator'
import { formatUnits } from '../data/format'
import { SINGLE_CHECK_UNITS } from '../data/constants'

/**
 * The risk surface, stated plainly. Every item here is drawn from "Risks we
 * cannot engineer away" in the contract design — the position is that these get
 * disclosed rather than hidden, so this section is not optional chrome.
 */
export function Explainer() {
  const { headroomWei, poolsRemaining } = useAccelerator()

  return (
    <section className="panel explainer">
      <h2 className="screen-title">How this works</h2>

      <h3>The pool buys one single check</h3>
      <p>
        A hundred tickets fund the cheapest route to one single-check-equivalent of Checks
        Originals. That check is deposited into the Black Check contract, which mints
        exactly {formatUnits(SINGLE_CHECK_UNITS)} $BLKCHK — one sixty-fourth of the entire
        supply that will ever exist. Every ticket is 1% of that.
      </p>

      <h3>There will be {poolsRemaining} more pools, at most</h3>
      <p>
        $BLKCHK has a hard maximum supply and {formatUnits(headroomWei)} of it is left unminted.
        Anyone can deposit a check and consume the same headroom, so this number only falls.
        When it reaches zero, minting reverts forever and this product ends.
      </p>

      <h3>You hold tokens, not a check</h3>
      <p>
        $BLKCHK is fungible. Anyone holding enough of it can call{' '}
        <code>exchange()</code> and pull any check straight back out of the Black Check
        contract — including the one your pool deposited. That is the contract working as
        designed, and it is harmless to you, but it means no ticket is ever a claim on a
        particular check.
      </p>

      <h3>Nothing depends on us cooperating</h3>
      <p>
        A pool that does not fill before its sale deadline, and a full pool that is not swept
        before its execute deadline, can both be moved to refunding by anyone. Refunds return
        the full ticket price and are never charged a fee. Pool ETH can only leave through a
        purchase or a claim — there is no withdrawal path.
      </p>

      <h3>The ceiling is the promise</h3>
      <p>
        Each pool publishes an immutable ETH ceiling before the first ticket sells, and it can
        never be raised. The sweep is required to spend under it and to produce at least the
        stated $BLKCHK. Whatever it does not spend is refunded to you when you claim.
      </p>
    </section>
  )
}

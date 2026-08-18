import { useAccelerator } from '../data/useAccelerator'
import { formatUnits } from '../data/format'
import { SINGLE_CHECK_UNITS } from '../data/constants'

/**
 * How the thing works, for someone who has never seen it. Rewritten for the
 * participant-driven lifecycle — the operator-and-tickets version it used to
 * describe no longer exists anywhere in the product.
 */
export function Explainer() {
  const { headroomWei, poolsRemaining } = useAccelerator()

  return (
    <section className="panel explainer">
      <div className="panel-head"><h2>How this works</h2></div>

      <ol>
        <li>
          <strong>A pool sits priced but idle.</strong> It tracks the cheapest way to end up
          holding one single Check — either buying one outright or buying smaller pieces and
          merging them, whichever the market makes cheaper this hour.
        </li>
        <li>
          <strong>The first deposit starts it.</strong> That opens a 72-hour window. Deposit any
          amount of ETH; your share of everything that follows is the share of the pool you put
          in. A first deposit must be at least 1% of the target, which keeps the holder list to
          a size the payout can actually iterate over.
        </li>
        <li>
          <strong>The target keeps moving.</strong> Listings get bought and relisted, so the
          quote floats right up until the sweep runs. A pool can be fully funded one minute and
          short the next. Nobody is ever asked for more.
        </li>
        <li>
          <strong>It sweeps itself.</strong> When the pool can afford the plan and every listing
          in it is still live, the purchase and the merges run in one transaction. No operator
          approves anything. Whoever pays the gas is reimbursed from the pool — that is what
          the buffer is raised for.
        </li>
        <li>
          <strong>You claim.</strong> The single check is deposited into the Black Check
          contract, minting exactly {formatUnits(SINGLE_CHECK_UNITS)} ◆ $BLKCHK. You get your
          pro-rata share of it, less a 1% fee, plus your share of whatever ETH went unspent.
        </li>
        <li>
          <strong>If it does not fund in time, everyone gets everything back.</strong> Anyone
          can settle an expired pool — nobody has to wait for us — and no fee is charged on a
          pool that never swept.
        </li>
      </ol>

      <p className="note">
        The output is not a surprise: the merge order is fixed, the lowest token id always
        survives, so the exact check the pool will produce is known before it spends anything.
      </p>

      <p className="note">
        $BLKCHK has a hard maximum supply and {formatUnits(headroomWei)} of it is left unminted
        — {poolsRemaining} pools, ever. This is a finite thing.
      </p>
    </section>
  )
}

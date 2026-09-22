import { Link } from 'react-router'
import { useAccelerator } from '../data/useAccelerator'
import { formatCountdown, formatEth, formatUnits } from '../data/format'
import {
  ACCELERATOR_ADDRESS,
  contractExplorerUrl,
  targetChain,
  isChainMode,
  targetChainId,
} from '../data/chain'
import { useWalletReadiness } from '../data/useWallet'
import { store } from '../mock/store'
import { breakEvenGasPriceWei, sweepCostWei, sweepGas } from '../data/gas'
import { MAX_REFUND_BPS } from '../data/constants'

/**
 * Diagnostics, not controls.
 *
 * This screen used to create pools and execute sweeps. Neither action exists
 * any more: a pool activates on its first deposit and sweeps itself when it can
 * afford its plan, and expiry is permissionless. There is no privileged role
 * left to give a screen to.
 *
 * What remains is worth keeping — the derived numbers that are otherwise spread
 * across the UI, on one page, for anyone debugging why a pool is or is not
 * moving. It is deliberately read-only: if a button ever appears here, the
 * no-operator property has been lost somewhere upstream.
 */
export function Operator() {
  const {
    currentPool, plan, predicted, fundingStatus, blocked, requiredWei, minDepositWei,
    fundingBps, windowEndsAt, now, headroomWei, poolsRemaining, onChain, isConnected,
  } = useAccelerator()
  const wallet = useWalletReadiness()

  return (
    <>
      <h1 className="screen-title">Diagnostics</h1>

      <section className="panel">
        <p className="note">
          Read-only. There is no operator: pools activate on their first deposit, sweep
          themselves once funded, and can be expired by anyone.
        </p>
      </section>

      {/* Which numbers you are even looking at. Everything below reads the same
        * whether it came from a contract or from an invented pool, and the one
        * question a person debugging this page starts with is which. */}
      <section className="panel">
        <div className="panel-head"><h2>Source</h2></div>
        <dl className="rowset">
          <div className="row">
            <dt>Mode</dt>
            <dd>{onChain ? 'chain' : 'mock'}</dd>
          </div>
          <div className="row">
            <dt>Contract</dt>
            <dd>
              {onChain && contractExplorerUrl ? (
                <a href={contractExplorerUrl} target="_blank" rel="noreferrer">
                  {ACCELERATOR_ADDRESS}
                </a>
              ) : (
                'none — nothing here is on a chain'
              )}
            </dd>
          </div>
          <div className="row">
            <dt>Network</dt>
            <dd>
              {!onChain
                ? '—'
                : !isConnected
                  ? `${targetChain.name} (${targetChainId}), no wallet connected`
                  : wallet.wrongNetwork
                    ? `wallet is on the wrong network; expected ${targetChain.name} (${targetChainId})`
                    : `${targetChain.name} (${targetChainId})`}
            </dd>
          </div>
          <div className="row">
            <dt>Clock</dt>
            <dd>
              {onChain ? 'block.timestamp' : 'mock clock'} · {new Date(now * 1000).toISOString()}
            </dd>
          </div>
          <div className="row">
            <dt>Mock state</dt>
            <dd>
              {isChainMode()
                ? '—'
                : store.isShared()
                  ? 'shared through accelerator_mock_state'
                  : 'local to this tab'}
            </dd>
          </div>
        </dl>
      </section>

      <section className="panel">
        <div className="panel-head"><h2>Current pool</h2></div>
        {!currentPool ? (
          <p className="note">No pool is open.</p>
        ) : (
          <dl className="rowset">
            <div className="row"><dt>Pool</dt><dd>#{currentPool.id}</dd></div>
            <div className="row"><dt>State</dt><dd>{currentPool.state}</dd></div>
            <div className="row">
              <dt>Funding status</dt>
              <dd>{fundingStatus ?? '—'}{blocked && ' (sweep deferred)'}</dd>
            </div>
            <div className="row"><dt>Raised</dt><dd>{formatEth(currentPool.totalDepositedWei)} ETH</dd></div>
            <div className="row"><dt>Target</dt><dd>{requiredWei === null ? '—' : `${formatEth(requiredWei)} ETH`}</dd></div>
            <div className="row"><dt>Progress</dt><dd>{(fundingBps / 100).toFixed(2)}%</dd></div>
            <div className="row"><dt>Peak</dt><dd>{(currentPool.peakFundingBps / 100).toFixed(0)}%</dd></div>
            <div className="row">
              <dt>Window ends</dt>
              <dd>{windowEndsAt === null ? 'not started' : formatCountdown(windowEndsAt - now)}</dd>
            </div>
            <div className="row"><dt>Holders</dt><dd>{currentPool.holders.length}</dd></div>
            <div className="row">
              <dt>Minimum first deposit</dt>
              <dd>{minDepositWei === null ? '—' : `${formatEth(minDepositWei)} ETH`}</dd>
            </div>
          </dl>
        )}
      </section>

      {/* Whether anyone can afford to press the button.
        *
        * `execute` is permissionless, which means nobody is obliged to call it.
        * A pool that cannot reimburse the gas its own sweep costs will sit
        * funded and unswept until its window expires and refunds everyone —
        * with no revert and no error to explain it. This is the only place that
        * failure is visible before it happens. */}
      <section className="panel">
        <div className="panel-head"><h2>Sweep economics</h2></div>
        {!plan || !currentPool ? (
          <p className="note">No plan to price.</p>
        ) : (
          <dl className="rowset">
            <div className="row">
              <dt>Tokens to buy and merge</dt>
              <dd>{plan.items.length} · {Math.max(plan.items.length - 1, 0)} merges</dd>
            </div>
            <div className="row">
              <dt>Estimated sweep gas</dt>
              <dd>{sweepGas(plan.items.length, plan.items.length).toLocaleString()}</dd>
            </div>
            <div className="row">
              {/* Six decimals: at sub-gwei basefees a sweep costs a fraction of
                * a milli-ETH, and three decimals renders every sweep as 0.000. */}
              <dt>Cost at 1 gwei</dt>
              <dd>
                {formatEth(sweepCostWei(plan.items.length, plan.items.length, 1_000_000_000n), 6)} ETH
              </dd>
            </div>
            <div className="row">
              <dt>Break-even gas price</dt>
              <dd>
                {(() => {
                  const raised = currentPool.totalDepositedWei
                  if (raised <= plan.quoteWei) return 'not yet funded'
                  const wei = breakEvenGasPriceWei(
                    raised, plan.quoteWei, plan.items.length, plan.items.length, MAX_REFUND_BPS,
                  )
                  return `${(Number(wei) / 1e9).toFixed(1)} gwei`
                })()}
              </dd>
            </div>
            <div className="row">
              <dt>Refund ceiling</dt>
              <dd>{MAX_REFUND_BPS / 100}% of the raise</dd>
            </div>
          </dl>
        )}
        <p className="note">
          Above the break-even price, sending the sweep costs the sender money and a
          rational one will not send it. Gas is estimated from the plan, against a curve
          measured on a fork — see contracts/test/AcceleratorSweepGas.t.sol.
        </p>
      </section>

      <section className="panel">
        <div className="panel-head"><h2>Live quote</h2></div>
        {!plan ? (
          <p className="note note-warn">
            No plan: not enough is listed to compose a single check right now.
          </p>
        ) : (
          <dl className="rowset">
            <div className="row"><dt>Route</dt><dd>{plan.route}</dd></div>
            <div className="row"><dt>Quote</dt><dd>{formatEth(plan.quoteWei)} ETH</dd></div>
            <div className="row"><dt>Buffer</dt><dd>{plan.bufferBps / 100}%</dd></div>
            <div className="row">
              <dt>Tokens</dt>
              <dd>{plan.items.reduce((n, i) => n + i.tokenIds.length, 0)}</dd>
            </div>
            <div className="row"><dt>Merges</dt><dd>{predicted?.merges ?? 0}</dd></div>
            <div className="row"><dt>Predicted output</dt><dd>#{predicted?.tokenId ?? '—'}</dd></div>
          </dl>
        )}
      </section>

      <section className="panel">
        <div className="panel-head"><h2>Supply</h2></div>
        <dl className="rowset">
          <div className="row"><dt>Unminted $BLKCHK</dt><dd>{formatUnits(headroomWei)} $BLKCHK</dd></div>
          <div className="row"><dt>Pools remaining, ever</dt><dd>{poolsRemaining}</dd></div>
        </dl>
      </section>

      <p className="note supply-line"><Link to="/">← Live pool</Link></p>
    </>
  )
}

import { contractExplorerUrl } from '../data/chain'

/**
 * The rules.
 *
 * Each rule is a claim you can scan for, followed by one line of consequence.
 * Written in the present tense throughout and addressed to the reader, because
 * these describe what the contract does to their money, not how a system
 * behaves in the abstract.
 */
const RULES: { title: string; body: string }[] = [
  {
    title: 'A pool waits, already priced',
    body: 'It tracks the cheapest way to end up holding one single Check: buying one outright, or buying smaller checks and merging them. The market decides which, and it can change hour to hour.',
  },
  {
    title: 'The first deposit starts the clock',
    body: 'That opens a 72-hour window. Deposit any amount of ETH — your share of everything that follows is the share of the pool you put in.',
  },
  {
    title: 'Opening a position has a minimum',
    body: 'A fixed amount, set when the contract was deployed and unchangeable afterwards. It keeps the depositor list short enough for the payout to iterate over. Unlike the target it never moves, so it cannot go stale between quoting it and sending it. Top-ups have no minimum, and a rising target never invalidates a position you already hold.',
  },
  {
    title: 'The target moves',
    body: 'Checks get bought and relisted, so the quote keeps changing until the moment the pool buys. A pool can be fully funded one minute and short the next. You are never asked for more.',
  },
  {
    title: 'The pool buys on its own',
    body: 'As soon as it can afford the plan and every check in that plan is still listed, the purchase and the merges run in a single transaction. Nobody approves it, and whoever pays the gas is repaid from the pool.',
  },
  {
    title: 'You know the result before it happens',
    body: 'The merge order is fixed and the lowest token id always survives, so the exact check the pool will produce — its colours included — can be worked out before it spends anything.',
  },
  {
    title: 'You claim your share',
    body: 'The single check goes into the Black Check contract, which mints $BLKCHK. You receive your share of that mint less a 1% fee, plus your share of any ETH the pool did not spend.',
  },
  {
    title: 'If it does not fund in time, you get everything back',
    body: 'Anyone can settle an expired pool — you never wait on us — and a pool that did not buy anything charges no fee.',
  },
]

export function Explainer() {
  return (
    <section className="panel explainer">
      <div className="panel-head"><h2>How this works</h2></div>
      <dl className="rules">
        {RULES.map(rule => (
          <div className="rule" key={rule.title}>
            <dt className="rule-title">{rule.title}</dt>
            <dd className="rule-body">{rule.body}</dd>
          </div>
        ))}
      </dl>
      <p className="rules-foot">
        $BLKCHK has a hard maximum supply, and 64 single checks exhaust it. This is a finite thing.
      </p>
      {contractExplorerUrl && (
        <p className="rules-foot">
          Every rule above is enforced by the contract, not by us.{' '}
          <a href={contractExplorerUrl} target="_blank" rel="noreferrer">
            Read it yourself ›
          </a>
        </p>
      )}
    </section>
  )
}

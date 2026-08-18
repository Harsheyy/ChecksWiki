/**
 * The rules.
 *
 * Structured rather than narrated: each rule gets a heading you can scan for
 * and one line of consequence underneath. The previous version was a numbered
 * list of paragraphs, which is the same information in a shape nobody reads
 * twice.
 */
const RULES: { title: string; body: string }[] = [
  {
    title: 'A pool sits priced but idle',
    body: 'It tracks the cheapest way to end up holding one single Check — buying one outright, or buying smaller pieces and merging them. Whichever the market makes cheaper this hour.',
  },
  {
    title: 'The first deposit starts the clock',
    body: 'That opens a 72-hour window. Deposit any amount of ETH; your share of everything that follows is the share of the pool you put in.',
  },
  {
    title: 'A first deposit must be at least 1% of the target',
    body: 'It keeps the depositor list to a size the payout can iterate over. Top-ups have no minimum, and a rising target never invalidates a position you already hold.',
  },
  {
    title: 'The target keeps moving',
    body: 'Listings get bought and relisted, so the quote floats right up until the sweep runs. A pool can be fully funded one minute and short the next. Nobody is ever asked for more.',
  },
  {
    title: 'It sweeps itself',
    body: 'When the pool can afford the plan and every listing in it is still live, the purchase and the merges run in one transaction. No operator approves anything, and whoever pays the gas is reimbursed from the pool — that is what the buffer is raised for.',
  },
  {
    title: 'The output is known in advance',
    body: 'The merge order is fixed and the lowest token id always survives, so the exact check the pool will produce — colours included — is computable before it spends anything.',
  },
  {
    title: 'You claim what you are owed',
    body: 'The single check is deposited into the Black Check contract, minting $BLKCHK. You get your pro-rata share of it less a 1% fee, plus your share of whatever ETH went unspent.',
  },
  {
    title: 'If it does not fund in time, everyone gets everything back',
    body: 'Anyone can settle an expired pool — nobody waits on us — and no fee is charged on a pool that never swept.',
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
      <p className="note rules-foot">
        $BLKCHK has a hard maximum supply, and 64 single checks exhaust it. This is a finite thing.
      </p>
    </section>
  )
}

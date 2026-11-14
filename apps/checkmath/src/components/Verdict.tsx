import { beamTilt } from '../calcMath'

interface VerdictProps {
  cheapestSinglePrice: number | null
  optimalCombinationCost: number | null
}

/**
 * The answer, first. A balance holds the two prices and dips toward the
 * cheaper route; the sentence underneath says the same thing in words, so the
 * verdict never depends on reading the drawing or the accent colour.
 */
export function Verdict({ cheapestSinglePrice: buy, optimalCombinationCost: build }: VerdictProps) {
  if (buy === null || build === null) {
    return (
      <p className="cm-verdict cm-verdict--empty">
        Not enough is listed right now to compare buying against building.
      </p>
    )
  }

  const buyWins = buy <= build
  const diff = Math.abs(build - buy)
  const multiplier = Math.max(buy, build) / Math.min(buy, build)
  const tilt = beamTilt(buy, build)

  return (
    <div className="cm-verdict-hero">
      <div className="cm-balance" aria-hidden="true">
        <div className={`cm-balance-side${buyWins ? ' is-win' : ''}`}>
          <span className="cm-balance-label">Buy one</span>
          <span className="cm-balance-price">{buy.toFixed(3)}</span>
        </div>
        <svg className="cm-balance-svg" viewBox="0 0 240 90">
          <path d="M120 30 L104 84 L136 84 Z" className="cm-balance-post" />
          <g className="cm-balance-beam" style={{ transform: `rotate(${tilt}deg)` }}>
            <line x1="20" y1="30" x2="220" y2="30" />
            <circle cx="20" cy="30" r={buyWins ? 9 : 6} className={buyWins ? 'is-win' : ''} />
            <circle cx="220" cy="30" r={buyWins ? 6 : 9} className={buyWins ? '' : 'is-win'} />
          </g>
          <circle cx="120" cy="30" r="4" className="cm-balance-pivot" />
        </svg>
        <div className={`cm-balance-side cm-balance-side--right${buyWins ? '' : ' is-win'}`}>
          <span className="cm-balance-label">Compose one</span>
          <span className="cm-balance-price">{build.toFixed(3)}</span>
        </div>
      </div>
      <p className="cm-verdict">
        <strong>{buyWins ? 'Buying one outright' : 'Composing one'}</strong> is cheaper right now —{' '}
        <strong>{diff.toFixed(3)} ETH</strong> less, a <strong>{multiplier.toFixed(2)}×</strong> gap.
      </p>
    </div>
  )
}

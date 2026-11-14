import type { CSSProperties } from 'react'
import type { Bracket, BracketLeaf } from '../bracket'

const COLUMNS = ['80', '40', '20', '10', '5', '4', '1']
const COL_W = 100 // viewBox units per column
const MAX_ROW = 30
const MIN_ROW = 11
const TARGET_H = 460

interface MergeBracketProps {
  bracket: Bracket
  highlightKey: string | null
  onHover: (key: string | null) => void
  svgFor: (tokenId: number) => string | undefined
  colorFor: (key: string) => string
  labelFor: (leaf: BracketLeaf) => string
}

/**
 * The merge plan, drawn: each token is a leaf in the column of its own size,
 * wired to its partner, merging rightwards one tier per column until the
 * single on the right. Real artwork where a row is tall enough to carry it.
 * Lines draw in column by column on mount; nothing moves under reduced motion.
 */
export function MergeBracket({ bracket, highlightKey, onHover, svgFor, colorFor, labelFor }: MergeBracketProps) {
  const rowH = Math.max(MIN_ROW, Math.min(MAX_ROW, TARGET_H / bracket.rows))
  const leaf = Math.max(8, rowH - 4)
  const H = Math.max(bracket.rows * rowH, 120)
  const W = COL_W * 7
  const yOf = (y: number) => (bracket.rows === 1 ? H / 2 : y * rowH + rowH / 2)
  const xOf = (level: number) => level * COL_W + COL_W / 2
  const showArt = rowH >= 20
  const single = bracket.leaves.length === 1

  const lit = (key: string | null | undefined) => highlightKey !== null && key === highlightKey

  return (
    <div className={`mb${highlightKey ? ' mb--focus' : ''}`} onMouseLeave={() => onHover(null)}>
      <div className="mb-cols" aria-hidden="true">
        {COLUMNS.map(c => <span key={c}>{c === '1' ? 'single' : `${c}s`}</span>)}
      </div>
      <div className="mb-stage" style={{ aspectRatio: `${W} / ${H}` }}>
        <svg className="mb-wires" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden="true">
          {bracket.merges.map((m, i) =>
            [m.a, m.b].map((c, j) => (
              <path
                key={`${i}-${j}`}
                className={`mb-wire${lit(m.key) ? ' is-lit' : ''}`}
                style={{ '--d': `${c.level * 140}ms` } as CSSProperties}
                d={`M${xOf(c.level)} ${yOf(c.y)} H${xOf(c.level) + COL_W / 2} V${yOf(m.y)} H${xOf(m.level)}`}
                pathLength={1}
                vectorEffect="non-scaling-stroke"
              />
            )),
          )}
        </svg>

        {bracket.merges.map((m, i) => (
          <span
            key={`m${i}`}
            className={`mb-merge${m === bracket.root ? ' mb-merge--root' : ''}${lit(m.key) ? ' is-lit' : ''}`}
            style={{ left: `${(xOf(m.level) / W) * 100}%`, top: `${(yOf(m.y) / H) * 100}%`, '--d': `${m.level * 140 + 120}ms` } as CSSProperties}
            aria-hidden="true"
          />
        ))}

        {bracket.leaves.map((l, i) => {
          const svg = l.tokenId !== undefined && (showArt || single) ? svgFor(l.tokenId) : undefined
          const size = single ? Math.min(H, 160) : leaf
          return (
            <button
              key={`${l.key}-${l.tokenId ?? i}`}
              type="button"
              className={`mb-leaf mb-leaf--${l.kind}${lit(l.key) ? ' is-lit' : ''}${single ? ' mb-leaf--single' : ''}`}
              style={{
                left: `${(xOf(l.level) / W) * 100}%`,
                top: `${(yOf(l.y) / H) * 100}%`,
                width: size,
                height: size,
                '--c': colorFor(l.key),
                '--d': `${i * 18}ms`,
              } as CSSProperties}
              aria-label={labelFor(l)}
              onMouseEnter={() => onHover(l.key)}
              onFocus={() => onHover(l.key)}
              onBlur={() => onHover(null)}
            >
              {svg ? <span className="mb-art" dangerouslySetInnerHTML={{ __html: svg }} /> : null}
            </button>
          )
        })}

        {!single && (
          <span
            className="mb-root"
            style={{ left: `${(xOf(6) / W) * 100}%`, top: `${(yOf(bracket.root.y) / H) * 100}%` }}
            aria-hidden="true"
          >
            <svg viewBox="0 0 36 36" width="22" height="22"><path d="M18 3l3.7 3.4 5-.6.9 4.9 4.4 2.4-2.1 4.6 2.1 4.6-4.4 2.4-.9 4.9-5-.6L18 33l-3.7-3.4-5 .6-.9-4.9-4.4-2.4 2.1-4.6L4 13.1l4.4-2.4.9-4.9 5 .6z" fill="currentColor" /><path d="M12.5 18.5l3.6 3.6 7.6-8" fill="none" stroke="#0a0a0a" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" /></svg>
          </span>
        )}
      </div>
    </div>
  )
}

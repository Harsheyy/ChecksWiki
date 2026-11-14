import type { CSSProperties } from 'react'
import { BOARD_UNITS, type Block } from '../boardLayout'

interface UnitBoardProps {
  blocks: Block[]
  /** Group key to light up; everything else dims. */
  highlightKey: string | null
  onHover: (key: string | null) => void
  /** Accessible label per block. */
  labelFor: (block: Block) => string
  /** Group colour, as a CSS colour. */
  colorFor: (block: Block) => string
  /** Artwork for a single-check block. */
  svgFor?: (block: Block) => string | undefined
  /** Short label drawn inside blocks of 4+ units, e.g. "5". */
  tagFor?: (block: Block) => string | undefined
  caption: string
}

/**
 * The 8×8 unit board. One cell is one 80-check unit; 64 of them are one
 * single. Each block is a token (or a share of one), drawn as the rectangle
 * its weight covers, and coloured by the group it belongs to.
 *
 * Blocks are buttons so keyboard users get the same hover link to the list
 * beside the board that pointer users do.
 */
export function UnitBoard({ blocks, highlightKey, onHover, labelFor, colorFor, svgFor, tagFor, caption }: UnitBoardProps) {
  const filled = blocks.filter(b => b.kind !== 'empty').reduce((s, b) => s + b.weight, 0)

  return (
    <figure className="cm-board-figure">
      <div
        className={`cm-board${highlightKey ? ' cm-board--focus' : ''}`}
        role="group"
        aria-label={`${caption}: ${filled} of ${BOARD_UNITS} units`}
        onMouseLeave={() => onHover(null)}
      >
        {blocks.map((b, i) => {
          const style = {
            gridRow: `${b.row + 1} / span ${b.rows}`,
            gridColumn: `${b.col + 1} / span ${b.cols}`,
            '--block-color': colorFor(b),
            '--i': i,
          } as CSSProperties
          if (b.kind === 'empty') {
            return <span key={`e${i}`} className="cm-block cm-block--empty" style={style} aria-hidden="true" />
          }
          const svg = b.kind === 'single' ? svgFor?.(b) : undefined
          const tag = b.kind !== 'single' && b.weight >= 4 ? tagFor?.(b) : undefined
          const lit = highlightKey === b.key
          return (
            <button
              key={`${b.key}-${b.tokenId ?? i}`}
              type="button"
              className={`cm-block cm-block--${b.kind}${lit ? ' is-lit' : ''}`}
              style={style}
              aria-label={labelFor(b)}
              onMouseEnter={() => onHover(b.key)}
              onFocus={() => onHover(b.key)}
              onBlur={() => onHover(null)}
            >
              {svg ? <span className="cm-block-art" dangerouslySetInnerHTML={{ __html: svg }} /> : null}
              {tag ? <span className="cm-block-tag" aria-hidden="true">{tag}</span> : null}
            </button>
          )
        })}
      </div>
      <figcaption className="cm-board-caption">
        <span className="cm-board-count">{filled}</span>/{BOARD_UNITS} units · {caption}
      </figcaption>
    </figure>
  )
}

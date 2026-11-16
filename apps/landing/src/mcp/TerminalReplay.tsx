import { useEffect, useRef, useState } from 'react'
import './term.css'
import { parseOutput } from './parseOutput'

interface TerminalReplayProps {
  prompt: string
  tool: string
  args: Record<string, unknown>
  output: string
  /** Smaller type, shorter hold — for the homepage teaser. */
  compact?: boolean
  label?: string
}

type Phase = { step: 'typing'; chars: number } | { step: 'calling' } | { step: 'output'; lines: number } | { step: 'hold' }

function Grid({ rows, shape, ground }: { rows: string[]; shape: string; ground: string }) {
  return (
    <span className="term-grid" role="img" aria-label={`Pattern: ${rows.join(' / ')}`}>
      {rows.map((r, y) =>
        r.trim().split(/\s+/).map((c, x) => (
          <span key={`${y}-${x}`} className="term-cell" style={{ background: c === '■' ? shape : ground, opacity: c === '■' ? 1 : 0.55 }} />
        )),
      )}
    </span>
  )
}

function Swatches({ rows }: { rows: string[][] }) {
  const cols = Math.max(...rows.map(r => r.length))
  return (
    <span className="term-grid" role="img" aria-label={`Composite colours: ${rows.map(r => r.join(' ')).join(' / ')}`}
      style={{ gridTemplateColumns: `repeat(${cols}, 14px)` }}>
      {rows.flatMap((r, y) => r.map((c, x) => <span key={`${y}-${x}`} className="term-cell" style={{ background: c }} />))}
    </span>
  )
}

const TYPE_MS = 32
const LINE_MS = 45
const CALL_MS = 650

function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
}

/**
 * A recorded assistant session, replayed: the question types out, the tool
 * call appears, then the result streams in line by line, holds, and loops.
 * Starts when scrolled into view and pauses off-screen. Under reduced motion
 * it renders the finished state and never moves.
 */
export function TerminalReplay({ prompt, tool, args, output, compact = false, label }: TerminalReplayProps) {
  const lines = parseOutput(output)
  const reduced = prefersReducedMotion()
  const final: Phase = { step: 'hold' }
  const [phase, setPhase] = useState<Phase>(reduced ? final : { step: 'typing', chars: 0 })
  const [visible, setVisible] = useState(false)
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const el = ref.current
    if (!el || reduced) return
    const io = new IntersectionObserver(([e]) => setVisible(e.isIntersecting), { threshold: 0.25 })
    io.observe(el)
    return () => io.disconnect()
  }, [reduced])

  useEffect(() => {
    if (!visible || reduced) return
    let delay: number
    let next: Phase
    if (phase.step === 'typing') {
      if (phase.chars < prompt.length) { delay = TYPE_MS; next = { step: 'typing', chars: phase.chars + 1 } }
      else { delay = 300; next = { step: 'calling' } }
    } else if (phase.step === 'calling') {
      delay = CALL_MS; next = { step: 'output', lines: 1 }
    } else if (phase.step === 'output') {
      if (phase.lines < lines.length) { delay = LINE_MS; next = { step: 'output', lines: phase.lines + 1 } }
      else { delay = 10; next = { step: 'hold' } }
    } else {
      delay = compact ? 3500 : 5000; next = { step: 'typing', chars: 0 }
    }
    const t = setTimeout(() => setPhase(next), delay)
    return () => clearTimeout(t)
  }, [phase, visible, reduced, prompt.length, lines.length, compact])

  const typed = phase.step === 'typing' ? prompt.slice(0, phase.chars) : prompt
  const showCall = phase.step !== 'typing'
  const shownLines = phase.step === 'output' ? phase.lines : phase.step === 'hold' ? lines.length : 0
  const argText = Object.keys(args).length ? JSON.stringify(args) : ''

  return (
    <div ref={ref} className={`term${compact ? ' term--compact' : ''}`} role="img" aria-label={label ?? `Example: asking "${prompt}" calls ${tool}`}>
      <div className="term-bar" aria-hidden="true">
        <span /><span /><span />
        <em>{label ?? 'claude'}</em>
      </div>
      <div className="term-body" aria-hidden="true">
        <p className="term-prompt">
          <span className="term-caret">›</span> {typed}
          {phase.step === 'typing' && <span className="term-cursor" />}
        </p>
        {showCall && (
          <p className="term-call">
            <span className="term-dot" data-busy={phase.step === 'calling' || undefined} />
            checks-wiki · <b>{tool}</b>
            <span className="term-args">({argText})</span>
          </p>
        )}
        {shownLines > 0 && (
          <div className="term-out">
            {lines.slice(0, shownLines).map((l, i) =>
              l.kind === 'grid' ? <Grid key={i} {...l} />
                : l.kind === 'swatches' ? <Swatches key={i} rows={l.rows} />
                : <span key={i} className="term-line">{l.text || '\u00a0'}</span>,
            )}
          </div>
        )}
      </div>
    </div>
  )
}

import { useId, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { createPortal } from 'react-dom'

/**
 * An info affordance for detail that would otherwise push the important
 * controls down the page.
 *
 * Opens on hover AND on click, because hover alone is unreachable on a touch
 * screen and unreachable by keyboard. The trigger is a real button so it can
 * be tabbed to, and the content is associated by id rather than title text,
 * which screen readers announce inconsistently and which cannot be styled.
 */
export function Tooltip({ label, children }: { label?: string; children: React.ReactNode }) {
  const [open, setOpen] = useState(false)
  const id = useId()

  return (
    <span className="tip">
      <button
        type="button"
        className="tip-trigger"
        aria-label={label ?? 'More information'}
        aria-expanded={open}
        aria-describedby={open ? id : undefined}
        onClick={() => setOpen(o => !o)}
        onMouseEnter={() => setOpen(true)}
        onMouseLeave={() => setOpen(false)}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
      >
        ?
      </button>
      {open && (
        <span role="tooltip" id={id} className="tip-body">
          {children}
        </span>
      )}
    </span>
  )
}

/**
 * A tooltip on an element that is already a control.
 *
 * The `?` trigger above cannot be used on a button — a button inside a button
 * is invalid — and `title` gives the browser's own tooltip: a second of delay,
 * no styling, and inconsistent announcement. This wraps the control instead
 * and opens on hover or keyboard focus.
 *
 * The wrapped control keeps an aria-label carrying the same information, which
 * is what assistive technology reads; this element is the sighted-pointer
 * version of it. Hover has no touch equivalent, so nothing important may live
 * here alone.
 */
export function HoverTip({ content, children }: { content: ReactNode; children: ReactNode }) {
  const [style, setStyle] = useState<CSSProperties | null>(null)
  const anchor = useRef<HTMLSpanElement>(null)
  const id = useId()

  /**
   * Positioned against the viewport and rendered into the body.
   *
   * The claim button lives inside the history table, which scrolls sideways on
   * narrow screens — and an element with overflow on one axis clips the other
   * too, so a tooltip positioned inside it was cut off by the table's own
   * edge. A portal escapes the clip; fixed coordinates keep it on the button.
   *
   * Below the control by default, flipping above when there is no room, which
   * is the top rows of a long table.
   */
  function open() {
    const rect = anchor.current?.getBoundingClientRect()
    if (!rect) return
    const room = window.innerHeight - rect.bottom
    setStyle({
      position: 'fixed',
      right: Math.max(8, window.innerWidth - rect.right),
      // One vertical offset, never both — see .hovertip-body.
      ...(room < 160
        ? { bottom: window.innerHeight - rect.top + 6, top: 'auto' as const }
        : { top: rect.bottom + 6, bottom: 'auto' as const }),
    })
  }

  return (
    <span
      ref={anchor}
      className="hovertip"
      onMouseEnter={open}
      onMouseLeave={() => setStyle(null)}
      onFocusCapture={open}
      onBlurCapture={() => setStyle(null)}
    >
      {children}
      {style &&
        createPortal(
          <span role="tooltip" id={id} className="tip-body hovertip-body" style={style}>
            {content}
          </span>,
          document.body,
        )}
    </span>
  )
}

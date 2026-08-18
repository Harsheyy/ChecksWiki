import { useId, useState } from 'react'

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

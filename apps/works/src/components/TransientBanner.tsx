import { useState, type AnimationEvent } from 'react'

/**
 * Renders a message that animates both in and out.
 *
 * The message is mirrored into local state rather than read straight from the
 * prop, because an exit animation has to play on an element whose reason for
 * existing is already gone. The moment `message` becomes '', a plain
 * `{message && <div/>}` unmounts the node and there is nothing left to
 * transition — the banner just blinks out. So the last non-empty string is held
 * mounted, flagged `is-leaving`, and only dropped once the animation reports it
 * has finished.
 *
 * The mirror is adjusted during render against a stored previous prop rather
 * than in an effect: React re-runs this component before committing, so the
 * banner never paints a frame showing the stale message.
 *
 * Keying on the held text remounts the element when one message replaces
 * another directly (connect -> sign, say), so the second one plays its entrance
 * instead of silently swapping the text inside an already-settled banner.
 */
export function TransientBanner({
  message,
  className = '',
}: {
  message: string
  className?: string
}) {
  const [held, setHeld] = useState(message)
  const [leaving, setLeaving] = useState(false)
  const [prevMessage, setPrevMessage] = useState(message)

  if (message !== prevMessage) {
    setPrevMessage(message)
    if (message) {
      setHeld(message)
      setLeaving(false)
    } else if (held) {
      setLeaving(true)
    }
  }

  if (!held) return null

  const onAnimationEnd = (e: AnimationEvent<HTMLDivElement>) => {
    // Only this element's own animation ends the exit, never one bubbling up.
    if (e.target !== e.currentTarget) return
    if (leaving) {
      setHeld('')
      setLeaving(false)
    }
  }

  return (
    <div
      key={held}
      className={`${className} ${leaving ? 'is-leaving' : 'is-entering'}`.trim()}
      onAnimationEnd={onAnimationEnd}
    >
      {held}
    </div>
  )
}

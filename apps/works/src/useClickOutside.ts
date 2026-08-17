// apps/works/src/useClickOutside.ts
//
// Closes a panel when a click lands outside it. Extracted from the two copies
// in Navbar so the recipe panels get the same behaviour rather than a third.
//
// `mousedown` rather than `click`, matching Navbar: a `click` only fires if
// mousedown and mouseup land on the same element, so starting a drag inside
// the panel and releasing outside it would not close — but starting a text
// selection inside and releasing outside would, which is worse.
import { useEffect, type RefObject } from 'react'

export function useClickOutside(
  ref: RefObject<HTMLElement | null>,
  onOutside: () => void,
  enabled = true,
) {
  useEffect(() => {
    if (!enabled) return
    function handler(e: MouseEvent) {
      const target = e.target as Node
      // A click on something already detached (a menu item that unmounted on
      // mousedown, say) is not "outside" in any useful sense — `contains`
      // would say false and close a panel the user never clicked away from.
      if (!target.isConnected) return
      if (!ref.current?.contains(target)) onOutside()
    }
    document.addEventListener('mousedown', handler)
    return () => document.removeEventListener('mousedown', handler)
  }, [ref, onOutside, enabled])
}

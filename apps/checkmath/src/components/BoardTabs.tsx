import { useRef, type KeyboardEvent } from 'react'

export type BoardTab = 'compose' | 'buy' | 'path'

const TABS: { id: BoardTab; label: string }[] = [
  { id: 'path', label: 'My path' },
  { id: 'compose', label: 'Compose' },
  { id: 'buy', label: 'Buy' },
]

/** WAI-ARIA tabs with roving tabindex: ←/→/Home/End move and select. */
export function BoardTabs({ value, onChange, idBase }: { value: BoardTab; onChange: (t: BoardTab) => void; idBase: string }) {
  const refs = useRef<(HTMLButtonElement | null)[]>([])

  function onKeyDown(e: KeyboardEvent, i: number) {
    let next = i
    if (e.key === 'ArrowRight') next = (i + 1) % TABS.length
    else if (e.key === 'ArrowLeft') next = (i - 1 + TABS.length) % TABS.length
    else if (e.key === 'Home') next = 0
    else if (e.key === 'End') next = TABS.length - 1
    else return
    e.preventDefault()
    onChange(TABS[next].id)
    refs.current[next]?.focus()
  }

  return (
    <div className="cm-tabs" role="tablist" aria-label="Ways to a single">
      {TABS.map((t, i) => (
        <button
          key={t.id}
          ref={el => { refs.current[i] = el }}
          type="button"
          role="tab"
          id={`${idBase}-tab-${t.id}`}
          aria-controls={`${idBase}-panel`}
          aria-selected={value === t.id}
          tabIndex={value === t.id ? 0 : -1}
          className="cm-tab"
          onClick={() => onChange(t.id)}
          onKeyDown={e => onKeyDown(e, i)}
        >
          {t.label}
        </button>
      ))}
    </div>
  )
}

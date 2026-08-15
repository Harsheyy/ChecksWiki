// apps/works/src/components/SkeletonPreview.tsx
//
// TEMPORARY, DEV-ONLY. Holds the feed skeleton and its loading banner on
// screen indefinitely so they can be looked at for longer than a real load
// lasts (a warm Token Works feed resolves in well under a second).
//
// Routed only under import.meta.env.DEV in main.tsx, so Vite drops it from the
// production bundle. Its styles are inline rather than in index.css on purpose:
// CSS is not tree-shaken, so a class block there would ship as dead bytes even
// though this component doesn't. Deleting this one file removes the whole
// thing — do that once the skeleton stops needing eyes on it.
import { useState, type CSSProperties } from 'react'
import { Navbar } from './Navbar'
import { FeedSkeleton } from './FeedSkeleton'

type Variant = 'token-works' | 'opensea' | 'curated'

const LABELS: Record<Variant, string> = {
  'token-works': 'Token Works permutations',
  'opensea':     'OpenSea permutations',
  'curated':     'curated checks',
}

const S: Record<string, CSSProperties> = {
  // Stands in for the real FilterBar's strip so the offsets below the navbar
  // match what the live page produces.
  filterStub: {
    position: 'fixed', top: 48, left: 0, right: 0, height: 40,
    background: '#0d0d0d', borderBottom: '1px solid #1e1e1e', zIndex: 30,
  },
  controls: {
    position: 'fixed', bottom: '1rem', left: '1rem',
    display: 'flex', alignItems: 'center', gap: '0.5rem',
    background: '#1a1a1a', border: '1px solid #333', borderRadius: 3,
    padding: '0.4rem 0.6rem', fontSize: '0.7rem', color: '#888', zIndex: 60,
  },
  btn: {
    background: '#111', border: '1px solid #2e2e2e', borderRadius: 2,
    color: '#888', font: 'inherit', padding: '0.2rem 0.45rem', cursor: 'pointer',
  },
  btnOn: {
    background: '#e8e8e8', border: '1px solid #e8e8e8', borderRadius: 2,
    color: '#111', font: 'inherit', padding: '0.2rem 0.45rem', cursor: 'pointer',
  },
  toggle: { display: 'flex', alignItems: 'center', gap: '0.25rem', cursor: 'pointer' },
}

export function SkeletonPreview() {
  const [variant, setVariant] = useState<Variant>('token-works')
  // Off by default: the live page hides the filter bar while the skeleton is
  // up. The toggle stays so the other offset can still be eyeballed.
  const [withFilters, setWithFilters] = useState(false)
  const [withBanner, setWithBanner] = useState(true)

  const viewportClass = `grid-viewport${
    withFilters ? ' grid-viewport--with-filters' : ''
  }${withBanner ? ' grid-viewport--with-error' : ''}`

  return (
    <>
      <Navbar ids="" loading={false} onIdsChange={() => {}} onPreview={() => {}} dbMode />

      {withBanner && (
        <div
          className={`loading-banner${withFilters ? ' loading-banner--below-filter' : ''}`}
          role="status"
        >
          <span className="loading-banner__bar" aria-hidden="true" />
          Loading {LABELS[variant]}…
        </div>
      )}

      {withFilters && <div style={S.filterStub} />}

      <FeedSkeleton viewportClass={viewportClass} />

      {/* Floating, and deliberately outside the toggled regions above — a
          control that can switch off its own container can't switch it back. */}
      <div style={S.controls}>
        {(['token-works', 'opensea', 'curated'] as Variant[]).map(v => (
          <button key={v} onClick={() => setVariant(v)} style={v === variant ? S.btnOn : S.btn}>
            {v}
          </button>
        ))}
        <label style={S.toggle}>
          <input type="checkbox" checked={withFilters} onChange={e => setWithFilters(e.target.checked)} />
          filter bar
        </label>
        <label style={S.toggle}>
          <input type="checkbox" checked={withBanner} onChange={e => setWithBanner(e.target.checked)} />
          banner
        </label>
      </div>
    </>
  )
}

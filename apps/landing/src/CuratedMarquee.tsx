import { useMemo } from 'react'
import type { CuratedState } from './useCuratedRenders'

/**
 * The community's hearted composites, scrolling past. Each tile is a real
 * four-token recipe and links straight into Explore with that recipe open,
 * so the strip doubles as the quickest way in.
 *
 * The track is the list twice over, slid by exactly half its width, which
 * loops without a seam. It pauses on hover or keyboard focus, and under
 * reduced motion becomes a plain row you scroll yourself.
 */
export function CuratedMarquee({ curated }: { curated: CuratedState }) {
  const tiles = useMemo(
    () => curated.renders.map(r => ({ ...r, html: r.svg() })).filter(r => r.html),
    [curated.renders],
  )

  if (curated.loading) {
    return (
      <section className="marquee" aria-label="Curated composites" aria-busy="true">
        <div className="marquee-track marquee-track--static">
          {Array.from({ length: 8 }, (_, i) => <span key={i} className="marquee-tile marquee-tile--skeleton" />)}
        </div>
      </section>
    )
  }
  if (tiles.length === 0) return null

  const loop = [...tiles, ...tiles]
  return (
    <section className="marquee" aria-labelledby="marquee-h">
      <div className="marquee-head">
        <h2 id="marquee-h" className="section-kicker">CURATED BY THE COMMUNITY</h2>
        <a className="marquee-more" href="/explore/curated">See all in Explore ›</a>
      </div>
      <div className="marquee-viewport">
        <ul className="marquee-track" style={{ animationDuration: `${tiles.length * 4}s` }}>
          {loop.map((t, i) => {
            const clone = i >= tiles.length
            return (
              <li key={`${t.id}-${i}`} aria-hidden={clone || undefined}>
                <a
                  className="marquee-tile"
                  href={`/explore/curated?recipe=${t.recipe.join(',')}`}
                  tabIndex={clone ? -1 : undefined}
                  aria-label={`Composite of #${t.recipe.join(', #')}${t.checks ? `, ${t.checks} checks` : ''}${t.colorBand ? `, ${t.colorBand} band` : ''} — ${t.likeCount} ${t.likeCount === 1 ? 'like' : 'likes'}. Open in Explore.`}
                >
                  <span className="marquee-art" dangerouslySetInnerHTML={{ __html: t.html }} />
                  <span className="marquee-meta">
                    <span>{t.checks ?? '—'} checks</span>
                    <span>♥ {t.likeCount}</span>
                  </span>
                </a>
              </li>
            )
          })}
        </ul>
      </div>
    </section>
  )
}

import { useMemo } from 'react'
import type { CuratedRender, CuratedState } from './useCuratedRenders'
import { shortAddress, useEnsNames } from './useEnsNames'

/* What the community hearted, ranked. The recipe (which four tokens) is never
 * shown or put in the link: opening a recipe costs credits in Explore, so the
 * rows link to the Curated page and the art and traits do the talking. */

const traits = (r: CuratedRender) => `${r.checks ?? '—'} checks${r.colorBand ? ` · ${r.colorBand} band` : ''}`

function useTiles(curated: CuratedState) {
  return useMemo(
    () => curated.renders.map(r => ({ r, html: r.svg() })).filter(t => t.html),
    [curated.renders],
  )
}

function Head({ title }: { title: string }) {
  return (
    <div className="marquee-head">
      <h2 className="section-kicker">{title}</h2>
      <a className="marquee-more" href="/explore/curated">See all in Explore ›</a>
    </div>
  )
}

/** Ranked like a leaderboard: thumbnail, traits, who curated it, likes. */
export function CuratedBoard({ curated, count = 6 }: { curated: CuratedState; count?: number }) {
  const tiles = useTiles(curated).slice(0, count)
  const names = useEnsNames(tiles.map(t => t.r.curator).filter((a): a is string => !!a))
  const curatorOf = (r: CuratedRender) => (r.curator ? names.get(r.curator.toLowerCase()) ?? shortAddress(r.curator) : null)
  if (!curated.loading && tiles.length === 0) return null
  return (
    <section className="cb" aria-label="Most-liked composites">
      <Head title="MOST LIKED" />
      <ol className="cb-list">
        {tiles.map(({ r, html }, i) => (
          <li key={r.id}>
            <a className="cb-row" href="/explore/curated" aria-label={`Number ${i + 1}: ${traits(r)}${curatorOf(r) ? `, curated by ${curatorOf(r)}` : ''}, ${r.likeCount} ${r.likeCount === 1 ? 'like' : 'likes'}. Open Curated in Explore.`}>
              <span className="cb-rank">{String(i + 1).padStart(2, '0')}</span>
              <span className="cb-art" dangerouslySetInnerHTML={{ __html: html }} />
              <span className="cb-main">
                <span className="cb-traits">{traits(r)}</span>
                {curatorOf(r) && <span className="cb-curator">Curated by <b>{curatorOf(r)}</b></span>}
              </span>
              <span className="cb-likes">♥ {r.likeCount}</span>
            </a>
          </li>
        ))}
      </ol>
    </section>
  )
}

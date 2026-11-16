// apps/works/src/components/PermutationCard.tsx
import { useRef, useEffect, useState } from 'react'
import type { PermutationResult } from '../useAllPermutations'
import { useRecipeArt } from '../recipes'

export interface LikeInfo {
  isLiked: boolean
  likeCount?: number     // undefined = nobody has liked this recipe yet
  firstCurator?: string  // wallet of the earliest liker; undefined until liked
  curatorLabel?: string  // that wallet's ENS name, or its shortened address
  alwaysShow?: boolean   // show heart without hover (curated page, or any liked card)
  canLike?: boolean      // false = disconnected; clicking opens the wallet modal
  onLike: () => void
}

interface PermutationCardProps {
  result: PermutationResult
  visible: boolean
  onClick: () => void
  likeInfo?: LikeInfo  // undefined = no wallet connected, hide heart
}

export function PermutationCard({ result, visible, onClick, likeInfo }: PermutationCardProps) {
  const { nodeAbcd } = result
  const cardRef = useRef<HTMLDivElement>(null)
  const [inView, setInView] = useState(false)

  useEffect(() => {
    const el = cardRef.current
    if (!el) return
    const observer = new IntersectionObserver(
      ([entry]) => { if (entry.isIntersecting) { setInView(true); observer.disconnect() } },
      { rootMargin: '200px' }
    )
    observer.observe(el)
    return () => observer.disconnect()
  }, [visible])

  // A locked card does not hold its tokens, so it cannot draw itself: its art
  // is worked out by the server and asked for once the card is on screen.
  const lockedArt = useRecipeArt(result.locked ? result.handle : undefined, inView)

  if (!visible) {
    return <div className="perm-card-spacer" ref={cardRef} />
  }

  const svg = !inView ? '' : result.locked ? lockedArt.svg : nodeAbcd.svg
  const failed = !!nodeAbcd.error || (!!result.locked && lockedArt.failed)
  const svgReady = !nodeAbcd.loading && !failed && !!svg

  function handleHeartClick(e: React.MouseEvent) {
    e.stopPropagation()  // don't open TreePanel
    likeInfo?.onLike()
  }

  return (
    <div className="perm-card" ref={cardRef} onClick={onClick}>
      {!svgReady && !failed && <div className="perm-card-pulse" />}
      {failed && <div className="perm-card-error">✕</div>}
      {svgReady && (
        <div className="perm-card-svg" dangerouslySetInnerHTML={{ __html: svg }} />
      )}
      {likeInfo && (
        <div
          // The connect prompt only renders where there's no curator to name —
          // attribution is the more useful thing to say about a found recipe.
          className={`perm-card-heart${likeInfo.alwaysShow ? ' perm-card-heart--always' : ''}${likeInfo.isLiked ? ' perm-card-heart--liked' : ''}${likeInfo.canLike === false && !likeInfo.curatorLabel ? ' perm-card-heart--no-connect' : ''}`}
          onClick={handleHeartClick}
          role="button"
          aria-label={
            likeInfo.curatorLabel
              ? `Curated by ${likeInfo.curatorLabel}. ${likeInfo.canLike === false ? 'Connect wallet to curate' : likeInfo.isLiked ? 'Unlike' : 'Like'}`
              : likeInfo.canLike === false ? 'Connect wallet to curate' : likeInfo.isLiked ? 'Unlike' : 'Like'
          }
        >
          {likeInfo.isLiked ? '♥' : '♡'}
          {/* A "0" next to an empty heart says nothing the empty heart didn't. */}
          {!!likeInfo.likeCount && (
            <span className="perm-card-heart-count">{likeInfo.likeCount}</span>
          )}
          {likeInfo.curatorLabel && (
            <span className="perm-card-heart-tip">Curated by {likeInfo.curatorLabel}</span>
          )}
        </div>
      )}
    </div>
  )
}

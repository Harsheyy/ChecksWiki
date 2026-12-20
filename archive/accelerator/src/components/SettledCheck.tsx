import { useCheckSvgs } from '../data/useChecksData'
import { useAccelerator } from '../data/useAccelerator'

/**
 * The check a settled pool sent to the Black Check contract.
 *
 * Used when there is no stored plan to render from — which is every pool read
 * off the chain, because the contract never knew the plan. It knows what it
 * bought and which token survived, and the survivor's artwork is now, by
 * definition, the single it became.
 */
export function SettledCheck({ tokenId, bought }: { tokenId: number; bought: number }) {
  const svgs = useCheckSvgs([tokenId])
  const { onChain } = useAccelerator()
  const art = svgs.get(tokenId)

  return (
    <figure className="plan-art">
      <div className="panel-head">
        <h2>The check it sent</h2>
      </div>
      <div className="composite-frame plan-art-frame">
        {art ? <span dangerouslySetInnerHTML={{ __html: art }} /> : <span className="check-card-empty" />}
      </div>
      <figcaption className="plan-art-caption">
        <span className="plan-art-id">#{tokenId}</span>
        <span className="plan-art-meta">
          single
          {bought > 1 ? ` · composed from ${bought} checks` : ' · bought outright'}
        </span>
        {/* The artwork comes from our index of MAINNET. A pool swept on a fork
          * turned this token into a single there and nowhere else, so the
          * index still shows what it was — which would otherwise read as the
          * page contradicting its own caption. */}
        {onChain && bought > 1 && (
          <span className="note">
            Artwork is from our mainnet index, which has not seen this merge.
          </span>
        )}
      </figcaption>
    </figure>
  )
}

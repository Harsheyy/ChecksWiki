import { useState } from 'react'
import { Footer } from '@checks-wiki/shared'
import { useCheckmathSnapshot, type CombinationItem } from './useCheckmathSnapshot'
import { useTokenImages } from './useTokenImages'
import { Navbar } from './components/Navbar'
import { CheapestSingle } from './components/CheapestSingle'
import { SweepCalculator } from './components/SweepCalculator'
import { OptimalCombination, type VariantKey } from './components/OptimalCombination'
import { Verdict } from './components/Verdict'
import { PriceHistory } from './components/PriceHistory'
import { useCheckmathHistory } from './useCheckmathHistory'

// Stable reference so `useTokenImages`'s effect deps don't see a "change"
// on every render when there's no snapshot yet (module-scope, not per-render).
const EMPTY_COMBINATION_ITEMS: CombinationItem[] = []

export default function App() {
  const { snapshot, loading, error } = useCheckmathSnapshot()
  const history = useCheckmathHistory()
  // Which combination variant the verdict section is talking about. Lifted out
  // of the card so the one-line verdict above it can't end up comparing a
  // different number from the one on display. Defaults to the executable,
  // Editions-free variant.
  const [variant, setVariant] = useState<VariantKey>('noEditions')
  const combination =
    variant === 'withEditions' ? snapshot?.combinationWithEditions : snapshot?.combinationNoEditions
  // Images are fetched for whichever variant is on screen; both bags are
  // Checks VV except for the Editions the with-Editions variant may pick.
  const { checksSvgByTokenId, editionsImageByTokenId } = useTokenImages(
    snapshot?.cheapestSingleTokenId ?? null,
    combination?.items ?? EMPTY_COMBINATION_ITEMS,
  )

  return (
    <div className="checkmath">
      <Navbar updatedAt={snapshot?.computedAt ?? null} />

      <header className="cm-header">
        <img src={`${import.meta.env.BASE_URL}checks-icon.svg`} alt="" className="cm-header-icon" width={40} height={40} />
        <h1>Checkmath</h1>
        <p className="cm-tagline">What's the cheapest way to own a Check?</p>
      </header>

      <main className="cm-main">
        {loading ? (
          <div className="cm-skeleton" role="status" aria-live="polite">
            <span className="sr-only">Loading the latest prices…</span>
            <span className="cm-skeleton-bar cm-skeleton-bar--lead" aria-hidden="true" />
            <span className="cm-skeleton-bar" aria-hidden="true" />
            <span className="cm-skeleton-bar" aria-hidden="true" />
            <span className="cm-skeleton-block" aria-hidden="true" />
          </div>
        ) : error ? (
          <div className="cm-error" role="alert">
            <p className="cm-error-title">Couldn't load the latest prices.</p>
            <p className="cm-error-body">
              The hourly price sync may be behind. Reload in a few minutes — the numbers come from a
              snapshot, so nothing is lost.
            </p>
            <button type="button" className="cm-button" onClick={() => window.location.reload()}>
              Retry
            </button>
          </div>
        ) : snapshot ? (
          <>
            {/* The answer first. Everything below it is the evidence. */}
            <section className="cm-panel cm-panel--verdict" aria-labelledby="verdict-heading">
              <h2 id="verdict-heading">Buy vs. Compose</h2>
              <Verdict
                cheapestSinglePrice={snapshot.cheapestSinglePrice}
                optimalCombinationCost={combination?.totalCost ?? null}
              />

              <div className="cm-compare">
                <div className="cm-compare-col">
                  <h3>Buy one outright</h3>
                  <p className="cm-compare-desc">The cheapest single Check listed right now.</p>
                  <CheapestSingle
                    price={snapshot.cheapestSinglePrice}
                    tokenId={snapshot.cheapestSingleTokenId}
                    isTokenWorks={snapshot.cheapestSingleIsTokenWorks}
                    svg={
                      snapshot.cheapestSingleTokenId !== null
                        ? checksSvgByTokenId.get(snapshot.cheapestSingleTokenId)
                        : undefined
                    }
                  />
                </div>

                <div className="cm-compare-col">
                  <h3>Compose one</h3>
                  <p className="cm-compare-desc">
                    The cheapest set of smaller pieces that merges into one single. Open a tier to
                    see the exact tokens.
                  </p>
                  <OptimalCombination
                    withEditions={snapshot.combinationWithEditions}
                    noEditions={snapshot.combinationNoEditions}
                    variant={variant}
                    onVariantChange={setVariant}
                    checksSvgByTokenId={checksSvgByTokenId}
                    editionsImageByTokenId={editionsImageByTokenId}
                  />
                </div>
              </div>
            </section>

            <PriceHistory
              days={history.days}
              loading={history.loading}
              error={history.error}
              current={snapshot}
            />

            <SweepCalculator
              checksSweepCost={snapshot.checksSweepCost}
              checksSweepCount={snapshot.checksSweepCount}
              editionsSweepCost={snapshot.editionsSweepCost}
              editionsSweepCount={snapshot.editionsSweepCount}
              tokenworksSweepCost={snapshot.tokenworksSweepCost}
              tokenworksSweepCount={snapshot.tokenworksSweepCount}
            />
          </>
        ) : null}
      </main>

      <Footer />
    </div>
  )
}

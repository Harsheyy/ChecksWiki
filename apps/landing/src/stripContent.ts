import type { WalletPath } from '@checks-wiki/shared/walletPath'

export function pathSentence(path: WalletPath): string {
  const next = path.singlesOwned + path.composableSingles > 0 ? 'next' : 'first'
  if (path.gapUnits === 0) return `Your pieces merge into ${path.composableSingles} single${path.composableSingles === 1 ? '' : 's'} right now — nothing to buy.`
  const units = `${path.gapUnits} unit${path.gapUnits === 1 ? '' : 's'}`
  const cost = path.cheapest?.totalCost
  return cost != null
    ? `You're ${units} (≈${cost.toFixed(2)} ETH) from your ${next} single.`
    : `You're ${units} from your ${next} single — not enough is listed to finish it today.`
}

/** What the wallet strip says: the credits CTA at zero, and the gap line always. */
export function stripContent(credits: number | null, path: WalletPath | null): { cta: boolean; pathLine: string | null } {
  return { cta: credits === 0, pathLine: path ? pathSentence(path) : null }
}

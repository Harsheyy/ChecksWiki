const WEI = 1_000_000_000_000_000_000n

/**
 * Truncates rather than rounds. A rounded-up balance that the user cannot
 * actually withdraw is a bug report waiting to happen.
 */
function fixed(value: bigint, decimals: number): string {
  // Sign is handled before the split: bigint division truncates toward zero, so
  // a negative value would otherwise leave the minus on the fraction and print
  // things like "0.0-781250". No balance should ever be negative, but a display
  // that garbles one hides the bug instead of showing it.
  const negative = value < 0n
  const abs = negative ? -value : value
  const sign = negative ? '-' : ''
  const whole = abs / WEI
  const frac = abs % WEI
  const padded = frac.toString().padStart(18, '0').slice(0, decimals)
  return decimals === 0 ? `${sign}${whole}` : `${sign}${whole}.${padded}`
}

/** ETH, three decimals by default — enough to distinguish ticket prices. */
export function formatEth(wei: bigint, decimals = 3): string {
  return fixed(wei, decimals)
}

/** $BLKCHK. Eight decimals, because a single ticket is 0.00015625. */
export function formatUnits(wei: bigint, decimals = 8): string {
  return fixed(wei, decimals)
}

export function formatAddress(address: string, ens: string | null): string {
  if (ens) return ens
  return `${address.slice(0, 6)}…${address.slice(-4)}`
}

/** Seconds remaining → "2d 04:11" / "04:11" / "0:09" / "closed". */
export function formatCountdown(seconds: number): string {
  if (seconds <= 0) return 'closed'

  const d = Math.floor(seconds / 86_400)
  const h = Math.floor((seconds % 86_400) / 3600)
  const m = Math.floor((seconds % 3600) / 60)
  const s = seconds % 60

  const pad = (n: number) => String(n).padStart(2, '0')
  const clock = `${pad(h)}:${pad(m)}:${pad(s)}`

  // Seconds are shown at every scale, including a window measured in days.
  // Without them the text changes once a minute, which reads as a stopped
  // clock rather than a slow one — and a countdown that looks stopped makes
  // people doubt everything else on the page.
  return d > 0 ? `${d}d ${clock}` : clock
}

export function formatDate(unixSeconds: number): string {
  return new Date(unixSeconds * 1000).toISOString().slice(0, 10)
}

/** 1000 → "10%", 250 → "2.5%". Trailing zeros dropped. */
export function formatBps(bps: number): string {
  const pct = bps / 100
  return `${Number.isInteger(pct) ? pct : pct.toFixed(1)}%`
}

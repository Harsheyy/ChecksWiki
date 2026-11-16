// CheckStruct is defined alongside the art port in packages/shared and
// re-exported here, so this app's `from './utils'` imports are unchanged.
import type { CheckStruct } from '@checks-wiki/shared/checksArt'
import { formatEther } from 'viem'

// Attribute name arrays mirror the Solidity source exactly.
// Source: ChecksMetadata.colorBand() and ChecksMetadata.gradients()
const COLOR_BAND_NAMES = ['Eighty', 'Sixty', 'Forty', 'Twenty', 'Ten', 'Five', 'One'] as const
const GRADIENT_NAMES = ['None', 'Linear', 'Double Linear', 'Reflected', 'Double Angled', 'Angled', 'Linear Z'] as const

export interface Attribute {
  trait_type: string
  value: string
}

export interface ParsedTokenURI {
  name: string
  svg: string
  attributes: Attribute[]
}

export type { CheckStruct } from '@checks-wiki/shared/checksArt'

export function colorBandName(index: number): string {
  return COLOR_BAND_NAMES[index] ?? 'Unknown'
}

export function gradientName(index: number): string {
  return GRADIENT_NAMES[index] ?? 'Unknown'
}

// Wei -> a short ETH string, trimmed to at most 3 decimals but never padded
// (0.5 stays "0.5", not "0.500"). Shared by TreePanel's price labels and the
// mint modal's cost breakdown so the two can't drift apart.
export function trimEth(wei: bigint): string {
  const s = formatEther(wei)
  const dot = s.indexOf('.')
  if (dot === -1) return s
  return s.slice(dot + 1).length <= 3 ? s : s.slice(0, dot + 4)
}

export function formatSpeed(speed: number): string {
  return speed === 4 ? '2x' : speed === 2 ? '1x' : '0.5x'
}

export function formatShift(direction: number): string {
  return direction === 0 ? 'IR' : 'UV'
}

export function parseTokenURI(dataUri: string): ParsedTokenURI {
  // Strip the "data:application/json;base64," prefix
  const base64 = dataUri.replace(/^data:application\/json;base64,/, '')
  const json = JSON.parse(atob(base64))

  // Strip the "data:image/svg+xml;base64," prefix from the image field
  const svgBase64 = json.image.replace(/^data:image\/svg\+xml;base64,/, '')
  const svg = atob(svgBase64)

  return {
    name: json.name,
    svg,
    attributes: json.attributes ?? [],
  }
}

export function mapCheckAttributes(check: CheckStruct): Attribute[] {
  const attrs: Attribute[] = []

  if (check.isRevealed && check.hasManyChecks) {
    attrs.push({ trait_type: 'Color Band', value: colorBandName(check.colorBand) })
    attrs.push({ trait_type: 'Gradient', value: gradientName(check.gradient) })
  }
  if (check.isRevealed && check.checksCount > 0) {
    attrs.push({ trait_type: 'Speed', value: formatSpeed(check.speed) })
    attrs.push({ trait_type: 'Shift', value: formatShift(check.direction) })
  }
  attrs.push({ trait_type: 'Checks', value: String(check.checksCount) })
  attrs.push({ trait_type: 'Day', value: String(check.stored.day) })

  return attrs
}

export function parseIds(raw: string): string[] {
  return raw
    .split(',')
    .map(s => s.trim())
    .filter(s => s.length > 0)
}

export function validateIds(ids: string[], hasKey: boolean): string {
  if (!hasKey) return 'VITE_ALCHEMY_API_KEY is not set in .env'
  if (ids.length < 4) return 'Enter at least 4 token IDs separated by commas.'
  for (const id of ids) {
    if (!/^\d+$/.test(id)) return `"${id}" is not a valid token ID.`
  }
  if (new Set(ids).size < ids.length) return 'All token IDs must be unique.'
  return ''
}

export interface CardState {
  name: string
  svg: string
  attributes: Attribute[]
  loading: boolean
  error: string
}

/** Fisher-Yates shuffle — returns a new array, leaving the input untouched. */
export function shuffled<T>(arr: readonly T[]): T[] {
  const a = [...arr]
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[a[i], a[j]] = [a[j], a[i]]
  }
  return a
}

export function isValidAddress(addr: string): boolean {
  return /^0x[0-9a-fA-F]{40}$/.test(addr)
}

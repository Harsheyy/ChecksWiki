// apps/works/src/filters.ts
//
// The filter model and its pure helpers. Kept apart from FilterBar.tsx so that
// file exports only its component, which is what fast refresh needs.
import type { Attribute } from './utils'

export interface Filters {
  checks: string
  colorBand: string
  gradient: string
  speed: string
  shift: string
  selectedIds: string[]
  priceMin: string
  priceMax: string
}

export function emptyFilters(): Filters {
  return {
    checks: '', colorBand: '', gradient: '', speed: '', shift: '',
    selectedIds: [],
    priceMin: '', priceMax: '',
  }
}

export function hasActiveFilters(f: Filters): boolean {
  return !!(
    f.checks || f.colorBand || f.gradient || f.speed || f.shift ||
    f.selectedIds.length > 0 || f.priceMin || f.priceMax
  )
}

/** Returns true if the attributes satisfy all active filters (AND logic; '' = pass all). */
export function matchesFilters(
  attributes: Attribute[],
  filters: Filters,
  tokenIds?: string[],
): boolean {
  function check(key: keyof Pick<Filters, 'checks' | 'colorBand' | 'gradient' | 'speed' | 'shift'>, traitType: string): boolean {
    if (!filters[key]) return true
    const attr = attributes.find(a => a.trait_type === traitType)
    if (!attr) return true  // unrevealed composites lack some attributes — pass all filters
    return filters[key] === attr.value
  }

  const attrMatch =
    check('checks', 'Checks') &&
    check('colorBand', 'Color Band') &&
    check('gradient', 'Gradient') &&
    check('speed', 'Speed') &&
    check('shift', 'Shift')

  if (!attrMatch) return false

  if (filters.selectedIds.length > 0 && tokenIds) {
    if (!filters.selectedIds.every(id => tokenIds.includes(id))) return false
  }

  return true
}

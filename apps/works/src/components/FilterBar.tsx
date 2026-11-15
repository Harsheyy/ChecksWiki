// apps/works/src/components/FilterBar.tsx
import { useState, useEffect, useMemo, useRef } from 'react'
import { emptyFilters, hasActiveFilters, type Filters } from '../filters'
import type { PermutationResult } from '../useAllPermutations'
import { useShuffleCooldown } from '../useShuffleCooldown'


function countActiveFilters(f: Filters): number {
  let n = 0
  if (f.checks) n++
  if (f.colorBand) n++
  if (f.gradient) n++
  if (f.speed) n++
  if (f.shift) n++
  if (f.selectedIds.length > 0) n++
  if (f.priceMin || f.priceMax) n++
  return n
}

const CHECKS_OPTIONS    = ['20', '10', '5', '4', '1']
const COLOR_BAND_OPTIONS = ['Eighty', 'Sixty', 'Forty', 'Twenty', 'Ten', 'Five', 'One']
const GRADIENT_OPTIONS  = ['None', 'Linear', 'Double Linear', 'Reflected', 'Double Angled', 'Angled', 'Linear Z']
const SPEED_OPTIONS     = ['0.5x', '1x', '2x']
const SHIFT_OPTIONS     = ['IR', 'UV']


interface FilterSelectProps {
  label: string
  options: string[]
  value: string
  onChange: (v: string) => void
  counts?: Map<string, number>
}

// Inline option pills for the mobile filter panel (replaces native <select>)
function PanelOptions({ options, value, onChange, counts }: Omit<FilterSelectProps, 'label'>) {
  const visible = counts ? options.filter(o => (counts.get(o) ?? 0) > 0) : options
  return (
    <div className="filter-panel-options">
      <button
        type="button"
        className={`filter-panel-option${!value ? ' filter-panel-option--active' : ''}`}
        onClick={() => onChange('')}
      >All</button>
      {visible.map(opt => (
        <button
          key={opt}
          type="button"
          className={`filter-panel-option${value === opt ? ' filter-panel-option--active' : ''}`}
          onClick={() => onChange(opt)}
        >
          {opt}{counts ? ` (${counts.get(opt) ?? 0})` : ''}
        </button>
      ))}
    </div>
  )
}

function FilterSelect({ label, options, value, onChange, counts }: FilterSelectProps) {
  const visibleOptions = counts
    ? options.filter(opt => (counts.get(opt) ?? 0) > 0)
    : options

  return (
    <label className="filter-select-label">
      <span className="filter-select-name">{label}</span>
      <select
        className="filter-select"
        value={value}
        onChange={e => onChange(e.target.value)}
      >
        <option value="">All</option>
        {visibleOptions.map(opt => (
          <option key={opt} value={opt}>
            {counts ? `${opt} (${counts.get(opt) ?? 0})` : opt}
          </option>
        ))}
      </select>
    </label>
  )
}

interface IdMultiSelectProps {
  tokenIdCounts: Map<string, number>
  selectedIds: string[]
  onChange: (ids: string[]) => void
}

function IdMultiSelect({ tokenIdCounts, selectedIds, onChange }: IdMultiSelectProps) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    function handler(e: MouseEvent) {
      if (!ref.current?.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', handler)
    return () => document.removeEventListener('mousedown', handler)
  }, [open])

  function toggle(id: string) {
    if (selectedIds.includes(id)) {
      onChange(selectedIds.filter(x => x !== id))
    } else {
      onChange([...selectedIds, id])
    }
  }

  const sorted = Array.from(tokenIdCounts.entries()).sort((a, b) => parseInt(a[0]) - parseInt(b[0]))

  return (
    <div className="filter-select-label filter-id-multi" ref={ref}>
      <span className="filter-select-name">Child IDs</span>
      <button
        type="button"
        className="filter-select filter-id-multi-btn"
        onClick={() => setOpen(o => !o)}
      >
        {selectedIds.length > 0 ? `(${selectedIds.length})` : 'ALL'}
      </button>
      {open && (
        <div className="filter-id-multi-dropdown">
          {sorted.map(([id, count]) => (
            <label key={id} className="filter-id-multi-option">
              <input
                type="checkbox"
                checked={selectedIds.includes(id)}
                onChange={() => toggle(id)}
              />
              <span>#{id} ({count})</span>
            </label>
          ))}
        </div>
      )}
    </div>
  )
}

function fmtEth(n: number): string {
  return parseFloat(n.toFixed(3)).toString()
}

interface PriceRangeFilterProps {
  priceMin: string
  priceMax: string
  priceRange?: { min: number; max: number }
  onChange: (min: string, max: string) => void
}

function PriceRangeFilter({ priceMin, priceMax, priceRange, onChange }: PriceRangeFilterProps) {
  const minError = priceMin !== '' && priceRange !== undefined && parseFloat(priceMin) < priceRange.min
  const maxError = priceMax !== '' && priceRange !== undefined && parseFloat(priceMax) > priceRange.max
  return (
    <label className="filter-select-label">
      <span className="filter-select-name">Price (Ξ)</span>
      <div className="filter-price-inputs">
        <input
          className={`filter-price-input${minError ? ' filter-price-input--error' : ''}`}
          type="number"
          step="0.001"
          min="0"
          placeholder={priceRange ? fmtEth(priceRange.min) : 'Min'}
          value={priceMin}
          onChange={e => onChange(e.target.value, priceMax)}
        />
        <span className="filter-price-sep">–</span>
        <input
          className={`filter-price-input${maxError ? ' filter-price-input--error' : ''}`}
          type="number"
          step="0.001"
          min="0"
          placeholder={priceRange ? fmtEth(priceRange.max) : 'Max'}
          value={priceMax}
          onChange={e => onChange(priceMin, e.target.value)}
        />
      </div>
    </label>
  )
}

interface FilterBarProps {
  filters: Filters
  onChange: (f: Filters) => void
  visible: number
  onShuffle?: () => void
  permutations?: PermutationResult[]  // visible permutations for counts
  curatedMode?: boolean
  walletOnly?: boolean
  onWalletOnlyChange?: (v: boolean) => void
  isConnected?: boolean
  hideIdFilter?: boolean
  priceRange?: { min: number; max: number }
  feedSource?: 'token-works' | 'opensea'
  onFeedSourceChange?: (v: 'token-works' | 'opensea') => void
}

export function FilterBar({ filters, onChange, visible, onShuffle, permutations, curatedMode, walletOnly, onWalletOnlyChange, isConnected, hideIdFilter, priceRange, feedSource, onFeedSourceChange }: FilterBarProps) {
  const { cooldown, start: startCooldown } = useShuffleCooldown()
  const [panelOpen, setPanelOpen] = useState(false)

  // Close panel on Escape
  useEffect(() => {
    if (!panelOpen) return
    function onKey(e: KeyboardEvent) { if (e.key === 'Escape') setPanelOpen(false) }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [panelOpen])

  const attributeCounts = useMemo(() => {
    if (!permutations?.length) return null
    const counts = {
      checks:    new Map<string, number>(),
      colorBand: new Map<string, number>(),
      gradient:  new Map<string, number>(),
      speed:     new Map<string, number>(),
      shift:     new Map<string, number>(),
    }
    const traitMap: Array<[keyof typeof counts, string]> = [
      ['checks',    'Checks'    ],
      ['colorBand', 'Color Band'],
      ['gradient',  'Gradient'  ],
      ['speed',     'Speed'     ],
      ['shift',     'Shift'     ],
    ]
    for (const p of permutations) {
      for (const [key, traitType] of traitMap) {
        const attr = p.nodeAbcd.attributes.find(a => a.trait_type === traitType)
        if (attr) {
          const val = String(attr.value)
          counts[key].set(val, (counts[key].get(val) ?? 0) + 1)
        }
      }
    }
    return counts
  }, [permutations])

  const tokenIdCounts = useMemo(() => {
    if (!permutations?.length) return null
    const counts = new Map<string, number>()
    for (const p of permutations) {
      for (const id of p.def.tokenIds ?? []) {
        counts.set(id, (counts.get(id) ?? 0) + 1)
      }
    }
    return counts
  }, [permutations])

  const uniqueCheckIdCount = useMemo(() => {
    if (!permutations?.length) return null
    const ids = new Set<string>()
    for (const p of permutations) {
      for (const id of p.def.tokenIds ?? []) ids.add(id)
    }
    return ids.size
  }, [permutations])

  useEffect(() => {
    if (!attributeCounts) return
    const check = (key: keyof Pick<Filters, 'checks' | 'colorBand' | 'gradient' | 'speed' | 'shift'>, map: Map<string, number>) => {
      const val = filters[key]
      return val && !map.has(val) ? key : null
    }
    const toReset = [
      check('checks',    attributeCounts.checks),
      check('colorBand', attributeCounts.colorBand),
      check('gradient',  attributeCounts.gradient),
      check('speed',     attributeCounts.speed),
      check('shift',     attributeCounts.shift),
    ].filter((k): k is 'checks' | 'colorBand' | 'gradient' | 'speed' | 'shift' => k !== null)

    const validSelected = tokenIdCounts
      ? filters.selectedIds.filter(id => tokenIdCounts.has(id))
      : filters.selectedIds
    const idReset = validSelected.length !== filters.selectedIds.length

    if (toReset.length > 0 || idReset) {
      onChange({
        ...filters,
        ...Object.fromEntries(toReset.map(k => [k, ''])),
        selectedIds: validSelected,
      })
    }
  }, [attributeCounts, tokenIdCounts])  // eslint-disable-line react-hooks/exhaustive-deps

  function update(key: keyof Filters, val: string) {
    onChange({ ...filters, [key]: val })
  }

  function clearAll() { onChange(emptyFilters()) }

  function handleShuffle() {
    if (!onShuffle || cooldown > 0) return
    onShuffle()
    startCooldown()
  }

  const isActive = hasActiveFilters(filters)
  const activeCount = countActiveFilters(filters)

  return (
    <>
      <div className="filter-strip">
        {/* ── Desktop: inline row ── */}
        <div className="filter-row">
          {feedSource && onFeedSourceChange && (
            <div className="filter-curated-toggle">
              <button
                type="button"
                className={`filter-mode-btn${feedSource === 'token-works' ? ' filter-mode-btn--active' : ''}`}
                onClick={() => onFeedSourceChange('token-works')}
              >Token Works</button>
              <button
                type="button"
                className={`filter-mode-btn${feedSource === 'opensea' ? ' filter-mode-btn--active' : ''}`}
                onClick={() => onFeedSourceChange('opensea')}
              >OpenSea</button>
            </div>
          )}
          {curatedMode && (
            <div className="filter-curated-toggle">
              <button
                type="button"
                className={`filter-mode-btn${!walletOnly ? ' filter-mode-btn--active' : ''}`}
                onClick={() => onWalletOnlyChange?.(false)}
              >Community</button>
              <button
                type="button"
                className={`filter-mode-btn${walletOnly ? ' filter-mode-btn--active' : ''}`}
                onClick={() => isConnected && onWalletOnlyChange?.(true)}
                title={!isConnected ? 'Connect wallet to see your likes' : undefined}
                disabled={!isConnected}
              >Mine</button>
            </div>
          )}
          {!hideIdFilter && tokenIdCounts && tokenIdCounts.size > 0 && (
            <IdMultiSelect
              tokenIdCounts={tokenIdCounts}
              selectedIds={filters.selectedIds}
              onChange={ids => onChange({ ...filters, selectedIds: ids })}
            />
          )}
          <FilterSelect label="Checks" options={CHECKS_OPTIONS} value={filters.checks} onChange={v => update('checks', v)} counts={attributeCounts?.checks} />
          <FilterSelect label="Color Band" options={COLOR_BAND_OPTIONS} value={filters.colorBand} onChange={v => update('colorBand', v)} counts={attributeCounts?.colorBand} />
          <FilterSelect label="Gradient"   options={GRADIENT_OPTIONS}   value={filters.gradient}  onChange={v => update('gradient', v)}  counts={attributeCounts?.gradient} />
          <FilterSelect label="Speed"      options={SPEED_OPTIONS}      value={filters.speed}     onChange={v => update('speed', v)}     counts={attributeCounts?.speed} />
          <FilterSelect label="Shift"      options={SHIFT_OPTIONS}      value={filters.shift}     onChange={v => update('shift', v)}     counts={attributeCounts?.shift} />
          {priceRange && (
            <PriceRangeFilter
              priceMin={filters.priceMin}
              priceMax={filters.priceMax}
              priceRange={priceRange}
              onChange={(min, max) => onChange({ ...filters, priceMin: min, priceMax: max })}
            />
          )}
          <span className="filter-count">
            Showing {visible}
            {uniqueCheckIdCount != null && (
              <span className="info-icon-wrapper" tabIndex={0} aria-label="info">
                <span className="info-icon" aria-hidden="true">ⓘ</span>
                <span className="info-tooltip" role="tooltip">
                  Showing a sample of all permutations.{uniqueCheckIdCount > 0 && ` This sample draws from ${uniqueCheckIdCount} unique Check IDs.`}
                </span>
              </span>
            )}
          </span>
          {isActive && <button type="button" className="filter-clear" onClick={clearAll}>Clear</button>}
          {onShuffle && (
            <button type="button" className="filter-shuffle" onClick={handleShuffle} disabled={cooldown > 0}>
              {cooldown > 0 ? `↻ ${cooldown}s` : '↻ Shuffle'}
            </button>
          )}
        </div>

        {/* ── Mobile: trigger bar ── */}
        <div className="filter-mobile-bar">
          <button
            type="button"
            className={`filter-mobile-trigger${isActive ? ' filter-mobile-trigger--active' : ''}`}
            onClick={() => setPanelOpen(true)}
          >
            {isActive ? `${activeCount} Filter${activeCount !== 1 ? 's' : ''}` : 'Filters'}
          </button>
          <span className="filter-count">
            Showing {visible}
            {uniqueCheckIdCount != null && (
              <span className="info-icon-wrapper" tabIndex={0} aria-label="info">
                <span className="info-icon" aria-hidden="true">ⓘ</span>
                <span className="info-tooltip" role="tooltip">
                  Showing a sample of all permutations.{uniqueCheckIdCount > 0 && ` This sample draws from ${uniqueCheckIdCount} unique Check IDs.`}
                </span>
              </span>
            )}
          </span>
          {isActive && <button type="button" className="filter-clear" onClick={clearAll}>Clear</button>}
          {onShuffle && (
            <button type="button" className="filter-shuffle" onClick={handleShuffle} disabled={cooldown > 0}>
              {cooldown > 0 ? `↻ ${cooldown}s` : '↻ Shuffle'}
            </button>
          )}
        </div>
      </div>

      {/* ── Mobile: side panel overlay ── */}
      {panelOpen && (
        <>
          <div className="filter-panel-backdrop" onClick={() => setPanelOpen(false)} />
          <div className="filter-panel">
            <div className="filter-panel-header">
              <span>Filters</span>
              <button type="button" className="filter-panel-close" onClick={() => setPanelOpen(false)} aria-label="Close">✕</button>
            </div>

            <div className="filter-panel-body">
              {feedSource && onFeedSourceChange && (
                <div className="filter-panel-group">
                  <span className="filter-select-name">Feed</span>
                  <div className="filter-mode-toggle">
                    <button
                      type="button"
                      className={`filter-mode-btn${feedSource === 'token-works' ? ' filter-mode-btn--active' : ''}`}
                      onClick={() => onFeedSourceChange('token-works')}
                    >Token Works</button>
                    <button
                      type="button"
                      className={`filter-mode-btn${feedSource === 'opensea' ? ' filter-mode-btn--active' : ''}`}
                      onClick={() => onFeedSourceChange('opensea')}
                    >OpenSea</button>
                  </div>
                </div>
              )}
              {curatedMode && (
                <div className="filter-panel-group">
                  <span className="filter-select-name">View</span>
                  <div className="filter-mode-toggle">
                    <button
                      type="button"
                      className={`filter-mode-btn${!walletOnly ? ' filter-mode-btn--active' : ''}`}
                      onClick={() => onWalletOnlyChange?.(false)}
                    >Community</button>
                    <button
                      type="button"
                      className={`filter-mode-btn${walletOnly ? ' filter-mode-btn--active' : ''}`}
                      onClick={() => isConnected && onWalletOnlyChange?.(true)}
                      title={!isConnected ? 'Connect wallet to see your likes' : undefined}
                      disabled={!isConnected}
                    >Mine</button>
                  </div>
                </div>
              )}
              {!hideIdFilter && tokenIdCounts && tokenIdCounts.size > 0 && (
                <div className="filter-panel-group">
                  <span className="filter-select-name">
                    Child IDs{filters.selectedIds.length > 0 ? ` (${filters.selectedIds.length})` : ''}
                  </span>
                  <div className="filter-id-panel-list">
                    {Array.from(tokenIdCounts.entries())
                      .sort((a, b) => parseInt(a[0]) - parseInt(b[0]))
                      .map(([id, count]) => (
                        <label key={id} className="filter-id-multi-option">
                          <input
                            type="checkbox"
                            checked={filters.selectedIds.includes(id)}
                            onChange={() => {
                              const selected = filters.selectedIds.includes(id)
                                ? filters.selectedIds.filter(x => x !== id)
                                : [...filters.selectedIds, id]
                              onChange({ ...filters, selectedIds: selected })
                            }}
                          />
                          <span>#{id} ({count})</span>
                        </label>
                      ))}
                  </div>
                </div>
              )}
              <div className="filter-panel-group">
                <span className="filter-select-name">Checks</span>
                <PanelOptions options={CHECKS_OPTIONS} value={filters.checks} onChange={v => update('checks', v)} counts={attributeCounts?.checks} />
              </div>

              <div className="filter-panel-group">
                <span className="filter-select-name">Color Band</span>
                <PanelOptions options={COLOR_BAND_OPTIONS} value={filters.colorBand} onChange={v => update('colorBand', v)} counts={attributeCounts?.colorBand} />
              </div>

              <div className="filter-panel-group">
                <span className="filter-select-name">Gradient</span>
                <PanelOptions options={GRADIENT_OPTIONS} value={filters.gradient} onChange={v => update('gradient', v)} counts={attributeCounts?.gradient} />
              </div>

              <div className="filter-panel-group">
                <span className="filter-select-name">Speed</span>
                <PanelOptions options={SPEED_OPTIONS} value={filters.speed} onChange={v => update('speed', v)} counts={attributeCounts?.speed} />
              </div>

              <div className="filter-panel-group">
                <span className="filter-select-name">Shift</span>
                <PanelOptions options={SHIFT_OPTIONS} value={filters.shift} onChange={v => update('shift', v)} counts={attributeCounts?.shift} />
              </div>

              {priceRange && (
                <div className="filter-panel-group">
                  <span className="filter-select-name">Price (Ξ)</span>
                  <div className="filter-panel-price-row">
                    <input
                      className="filter-panel-price-input"
                      type="number"
                      step="0.001"
                      min="0"
                      placeholder={fmtEth(priceRange.min)}
                      value={filters.priceMin}
                      onChange={e => onChange({ ...filters, priceMin: e.target.value })}
                    />
                    <span className="filter-panel-price-sep">–</span>
                    <input
                      className="filter-panel-price-input"
                      type="number"
                      step="0.001"
                      min="0"
                      placeholder={fmtEth(priceRange.max)}
                      value={filters.priceMax}
                      onChange={e => onChange({ ...filters, priceMax: e.target.value })}
                    />
                  </div>
                </div>
              )}

            </div>

            <div className="filter-panel-footer">
              {isActive && (
                <button type="button" className="filter-clear" onClick={() => { clearAll(); setPanelOpen(false) }}>
                  Clear all
                </button>
              )}
              <button type="button" className="filter-panel-done" onClick={() => setPanelOpen(false)}>
                Done
              </button>
            </div>
          </div>
        </>
      )}
    </>
  )
}

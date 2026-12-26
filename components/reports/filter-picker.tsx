'use client'

// -----------------------------------------------------------------------------
// Filter Picker
// -----------------------------------------------------------------------------
// The "Filters" section of the report form. It can be opened and closed. Nothing
// is filtered here: the choices go into the page address when Run is pressed,
// and the server then chooses the items (see lib/report-filters.ts).
//
// A list with everything selected is kept as null, which means "not used".
// -----------------------------------------------------------------------------

import { useState } from 'react'
import { ChevronDown, ChevronRight } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  countFilters,
  FILTER_NAMES,
  LIST_FILTERS,
  sourceKey,
  STATUS_LABELS,
  STATUSES,
  type FilterOption,
  type FilterOptions,
  type ListFilter,
  type ReportFilters,
} from '@/lib/report-filters'

const KIT_HINT = "Shows the items in the kit's parts list, with all their stock and activity."

export default function FilterPicker({ filters, options, isOpen, onOpenChange, onChange, onClear, isPending }: {
  filters: ReportFilters
  options: FilterOptions | null // null if the lists could not be loaded
  isOpen: boolean
  onOpenChange: (isOpen: boolean) => void
  onChange: (filters: ReportFilters) => void
  onClear: () => void
  isPending: boolean
}) {
  const count = countFilters(filters)
  const Arrow = isOpen ? ChevronDown : ChevronRight

  return (
    <div className="rounded-lg border border-slate-200">
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
        <button
          type="button" aria-expanded={isOpen} aria-controls="report-filters"
          onClick={() => onOpenChange(!isOpen)}
          className="flex items-center gap-1.5 text-sm font-medium text-slate-800 hover:text-brand-navy"
        >
          <Arrow aria-hidden className="h-4 w-4" />
          {`Filters (${count === 0 ? 'none' : count} in use)`}
        </button>
        {count > 0 && (
          <Button type="button" variant="outline" size="sm" disabled={isPending} onClick={onClear}>
            Clear filters
          </Button>
        )}
      </div>

      <div id="report-filters" hidden={!isOpen} className="border-t border-slate-200 p-3">
        {isOpen && (
          <div className="grid gap-4 md:grid-cols-2">
            {options === null ? (
              <p className="text-sm text-slate-500">The lists to choose from could not be loaded.</p>
            ) : (
              LIST_FILTERS.map((key) => (
                <CheckList
                  key={key} filter={key} options={options[key]} chosen={filters[key]}
                  onChange={(chosen) => onChange({ ...filters, [key]: chosen })}
                />
              ))
            )}
            <fieldset className="space-y-1.5">
              <legend className="text-sm font-medium">Status</legend>
              {STATUSES.map((status) => (
                <label key={status} className="flex items-center gap-2 text-sm">
                  <input
                    type="radio" name="report-status" checked={filters.status === status}
                    onChange={() => onChange({ ...filters, status })}
                  />
                  {STATUS_LABELS[status]}
                </label>
              ))}
            </fieldset>
          </div>
        )}
      </div>
    </div>
  )
}

// One filter: a list with check boxes. Only the list of items can be searched.
function CheckList({ filter, options, chosen, onChange }: {
  filter: ListFilter
  options: FilterOption[]
  chosen: string[] | null
  onChange: (chosen: string[] | null) => void
}) {
  const [search, setSearch] = useState('')
  const { title } = FILTER_NAMES[filter]

  // The address may spell a source with other capital letters than the list
  const clean = (value: string) => (filter === 'source' ? sourceKey(value) : value)
  const selected = new Set((chosen ?? options.map(({ value }) => value)).map(clean))

  function toggle(option: FilterOption) {
    const next = options
      .filter(({ value }) => (value === option.value) !== selected.has(clean(value)))
      .map(({ value }) => value)
    onChange(next.length === options.length ? null : next)
  }

  const words = search.trim().toLowerCase()
  const shown = options.filter(({ label }) => label.toLowerCase().includes(words))
  const count = options.filter(({ value }) => selected.has(clean(value))).length

  return (
    <fieldset className="min-w-0 space-y-1.5">
      <legend className="text-sm font-medium">{title}</legend>
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" variant="outline" size="sm" aria-label={`Select All: ${title}`}
                onClick={() => onChange(null)}>
          Select All
        </Button>
        <Button type="button" variant="outline" size="sm" aria-label={`Deselect All: ${title}`}
                onClick={() => onChange([])}>
          Deselect All
        </Button>
        <span className="text-xs text-slate-500">{`${count} of ${options.length} selected`}</span>
      </div>
      {filter === 'kit' && <p className="text-xs text-slate-500">{KIT_HINT}</p>}
      {filter === 'item' && (
        <Input
          type="search" placeholder="Search by SKU or name" aria-label="Search items" value={search}
          onChange={(e) => setSearch(e.target.value)}
          // Enter would run the report
          onKeyDown={(e) => { if (e.key === 'Enter') e.preventDefault() }}
        />
      )}
      {words !== '' && (
        <p className="text-xs text-slate-500">
          Select All and Deselect All change every item, also those that the search does not show.
        </p>
      )}
      <div className="max-h-48 overflow-y-auto rounded-lg border border-slate-200 p-2 space-y-1">
        {shown.map((option) => (
          <label key={option.value} className="flex items-start gap-2 text-sm">
            <input type="checkbox" className="mt-1" checked={selected.has(clean(option.value))}
                   onChange={() => toggle(option)} />
            <span className="min-w-0 break-words">{option.label}</span>
          </label>
        ))}
        {shown.length === 0 && (
          <p className="text-sm text-slate-400">{words === '' ? 'There is nothing to choose.' : 'Nothing found.'}</p>
        )}
      </div>
    </fieldset>
  )
}

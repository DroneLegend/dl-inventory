'use client'

// -----------------------------------------------------------------------------
// Picker Section
// -----------------------------------------------------------------------------
// A part of the report form that can be opened and closed. Filters and Columns
// both use it.
// -----------------------------------------------------------------------------

import { ChevronDown, ChevronRight } from 'lucide-react'

export default function PickerSection({ id, title, action, isOpen, onOpenChange, children }: {
  id: string
  title: string
  action: React.ReactNode // a button on the right of the title, or nothing
  isOpen: boolean
  onOpenChange: (isOpen: boolean) => void
  children: React.ReactNode
}) {
  const Arrow = isOpen ? ChevronDown : ChevronRight
  return (
    <div className="rounded-lg border border-slate-200">
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
        <button
          type="button" aria-expanded={isOpen} aria-controls={id}
          onClick={() => onOpenChange(!isOpen)}
          className="flex items-center gap-1.5 text-sm font-medium text-slate-800 hover:text-brand-navy"
        >
          <Arrow aria-hidden className="h-4 w-4" />
          {title}
        </button>
        {action}
      </div>
      <div id={id} hidden={!isOpen} className="border-t border-slate-200 p-3">
        {isOpen && children}
      </div>
    </div>
  )
}

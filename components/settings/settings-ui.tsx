// -----------------------------------------------------------------------------
// Settings Building Blocks
// -----------------------------------------------------------------------------
// Small pieces shared by the four sections of the Settings page.
// -----------------------------------------------------------------------------

import { ArrowDown, ArrowUp } from 'lucide-react'

// The list of report line names already in use. An input with this `list`
// suggests them while typing.
export const REPORT_LINE_LIST_ID = 'report-line-names'

export const HEAD_ROW_CLASS =
  'border-b border-slate-200 bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500'
export const SELECT_CLASS =
  'h-8 w-full rounded-lg border border-input bg-white px-2 text-sm outline-none focus-visible:border-ring disabled:opacity-50'

// White card with a title and a short explanation
export function Section({
  title, description, children,
}: {
  title: string
  description: string
  children: React.ReactNode
}) {
  return (
    <section className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
      <div>
        <h3 className="text-lg font-semibold text-slate-800">{title}</h3>
        <p className="text-sm text-slate-500 mt-0.5">{description}</p>
      </div>
      {children}
    </section>
  )
}

// Text button used in table rows
export function RowButton({
  onClick, disabled, children,
}: {
  onClick: () => void
  disabled: boolean
  children: React.ReactNode
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="text-xs text-slate-500 hover:text-brand-navy disabled:opacity-50"
    >
      {children}
    </button>
  )
}

// Up and down arrows to change the order of a list
export function MoveButtons({
  name, isFirst, isLast, disabled, onMove,
}: {
  name: string
  isFirst: boolean
  isLast: boolean
  disabled: boolean
  onMove: (step: -1 | 1) => void
}) {
  const buttonClass = 'text-slate-400 hover:text-brand-navy disabled:opacity-30'
  return (
    <span className="inline-flex gap-1">
      <button type="button" onClick={() => onMove(-1)} disabled={disabled || isFirst}
              aria-label={`Move ${name} up`} title="Move up" className={buttonClass}>
        <ArrowUp className="h-4 w-4" />
      </button>
      <button type="button" onClick={() => onMove(1)} disabled={disabled || isLast}
              aria-label={`Move ${name} down`} title="Move down" className={buttonClass}>
        <ArrowDown className="h-4 w-4" />
      </button>
    </span>
  )
}

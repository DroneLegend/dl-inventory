'use client'

// -----------------------------------------------------------------------------
// Column Picker
// -----------------------------------------------------------------------------
// The "Columns" section of the report form: which columns the table has, and in
// which order. The choices go into the page address when Run is pressed. The
// rules are in lib/report-columns.ts.
// -----------------------------------------------------------------------------

import PickerSection from '@/components/reports/picker-section'
import { MoveButtons } from '@/components/settings/settings-ui'
import { Button } from '@/components/ui/button'
import {
  chosenColumns,
  columnLabel,
  defaultColumns,
  isAvailable,
  isChangeColumn,
  moveColumn,
  type ColumnKey,
  type Show,
} from '@/lib/report-columns'
import type { ReportView } from '@/lib/report-periods'
import { cn } from '@/lib/utils'

export default function ColumnPicker({ view, show, periodCount, order, chosen, isOpen, onOpenChange, onChange }: {
  view: ReportView
  show: Show
  periodCount: number
  order: ColumnKey[] // every column of the view, also those that are not chosen
  chosen: ColumnKey[] | null // null for the default columns
  isOpen: boolean
  onOpenChange: (isOpen: boolean) => void
  onChange: (order: ColumnKey[], chosen: ColumnKey[] | null) => void
}) {
  const checked = new Set<ColumnKey>(chosen ?? order)

  function update(newOrder: ColumnKey[], newChecked: Set<ColumnKey>) {
    onChange(newOrder, chosenColumns(view, newOrder.filter((key) => newChecked.has(key))))
  }
  function toggle(key: ColumnKey) {
    const next = new Set(checked)
    if (!next.delete(key)) next.add(key)
    update(order, next)
  }

  return (
    <PickerSection
      id="report-columns" title={`Columns (${chosen === null ? 'default' : 'changed'})`}
      isOpen={isOpen} onOpenChange={onOpenChange}
      action={
        <Button type="button" variant="outline" size="sm" onClick={() => onChange(defaultColumns(view), null)}>
          Restore default columns
        </Button>
      }
    >
      <ul className="max-w-md space-y-1">
        {order.map((key) => {
          const label = columnLabel(view, key)
          const canShow = isAvailable(view, key, show, periodCount)
          return (
            <li key={key} className="flex items-center justify-between gap-3">
              <label className={cn('flex items-center gap-2 text-sm', !canShow && 'text-slate-400')}>
                <input type="checkbox" checked={checked.has(key)} disabled={!canShow} onChange={() => toggle(key)} />
                {label}
                {!canShow && (
                  <span className="text-xs">
                    {isChangeColumn(view, key) && periodCount < 2
                      ? '(not available with one period or date)'
                      : '(not available with this choice of units or dollars)'}
                  </span>
                )}
              </label>
              <MoveButtons
                name={label} disabled={false}
                // It cannot move when the order would stay the same
                isFirst={moveColumn(view, order, key, -1) === order}
                isLast={moveColumn(view, order, key, 1) === order}
                onMove={(step) => update(moveColumn(view, order, key, step), checked)}
              />
            </li>
          )
        })}
      </ul>
    </PickerSection>
  )
}

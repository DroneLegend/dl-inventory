// -----------------------------------------------------------------------------
// Movement Table
// -----------------------------------------------------------------------------
// One row for each item, and for each period: opening, received, used,
// adjustments, cost change and closing, in units with the dollars below them.
// Everything is worked out in lib/movement-view.ts. This file only shows it.
// -----------------------------------------------------------------------------

import { Fragment } from 'react'
import {
  Amount,
  ColumnHeadings,
  FailureBox,
  GroupHeadingRow,
  groupStart,
  ItemCells,
  ItemHeadings,
  NoCostNote,
  NoItemsRow,
  NUMBER_CELL,
  ReportTitle,
  SubHeading,
  SubtotalRow,
  TableBox,
  TotalCells,
  Units,
} from '@/components/reports/table-parts'
import { formatDollars, formatUnits } from '@/lib/inventory-value'
import {
  MOVEMENT_COLUMNS,
  type MovementPeriod,
  type MovementView,
  type MovementViewRow,
} from '@/lib/movement-view'
import type { Grouped, MovementGroup, Subtotal } from '@/lib/report-groups'
import { groupFailures, movementFailures, movementNotes } from '@/lib/report-notes'
import type { MovementRow } from '@/lib/reports'
import { cn } from '@/lib/utils'

export default function MovementTable({ view, grouped, runAt }: {
  view: MovementView
  grouped?: Grouped<MovementGroup> // only when the rows are in groups
  runAt: string // for example "Dec 24, 2026, 3:15 PM"
}) {
  const { periods, rows, hasFailures } = view
  const groupProblems = groupFailures(grouped?.problems ?? [])
  const numberColumns = periods.length * MOVEMENT_COLUMNS.length
  const totalsFailed = periods.some((period) => period.failedTotals !== null)

  return (
    <section className="space-y-4">
      <ReportTitle title="Movement" runAt={runAt} />

      <p className="text-sm text-slate-700">
        Opening + Received - Used + Adjustments + Cost change = Closing
      </p>

      {hasFailures ? (
        <FailureBox lines={movementFailures(view)} />
      ) : (
        <p className="text-sm text-green-700">Every item that could be checked balances.</p>
      )}

      {groupProblems.length > 0 && <FailureBox lines={groupProblems} />}

      <TableBox label="Movement table">
        <thead className="sticky top-0 z-20">
          <tr>
            <ItemHeadings />
            <ColumnHeadings columns={periods} span={MOVEMENT_COLUMNS.length} />
          </tr>
          <tr>
            {periods.map((period, i) => (
              <Fragment key={period.key}>
                {MOVEMENT_COLUMNS.map(({ key, label }, j) => (
                  <SubHeading key={key} className={cn(j === 0 && groupStart(i), 'bg-slate-50')}>{label}</SubHeading>
                ))}
              </Fragment>
            ))}
          </tr>
        </thead>

        {grouped && rows.length > 0 ? (
          grouped.groups.map((group) => (
            <tbody key={group.key}>
              <GroupHeadingRow name={group.name} span={numberColumns} />
              {group.rows.map((row) => <ItemRow key={row.itemId} row={row} periods={periods} />)}
              <SubtotalRow name={group.name}>
                {group.cells.map((cells, i) => (
                  <Fragment key={periods[i].key}>
                    <MovementCells subtotalOf={(key) => cells[key]} isExcluded={group.isExcluded} periodIndex={i} />
                  </Fragment>
                ))}
              </SubtotalRow>
            </tbody>
          ))
        ) : (
          <tbody>
            {rows.map((row) => <ItemRow key={row.itemId} row={row} periods={periods} />)}
            {rows.length === 0 && <NoItemsRow span={2 + numberColumns} />}
          </tbody>
        )}

        <tfoot className={cn('font-semibold', totalsFailed ? 'bg-red-50 text-red-700' : 'bg-slate-50 text-slate-800')}>
          <tr className="[&>*]:border-t-2 [&>*]:border-t-slate-300">
            <TotalCells isFailed={totalsFailed} />
            {periods.map((period, i) => (
              <Fragment key={period.key}>
                <MovementCells subtotalOf={columnOf(period.totals)} isExcluded={false} periodIndex={i} />
              </Fragment>
            ))}
          </tr>
        </tfoot>
      </TableBox>

      {/* What the dollar totals leave out, and what could not be checked */}
      <div className="space-y-3 text-sm text-slate-600">
        {periods.map((period) => <PeriodNotes key={period.key} period={period} />)}
      </div>
    </section>
  )
}

// ---- Pieces ------------------------------------------------------------------

// One item, with every period
function ItemRow({ row, periods }: { row: MovementViewRow; periods: MovementPeriod[] }) {
  return (
    <tr className={cn('[&>*]:border-b [&>*]:border-slate-100', row.isFailed && 'bg-red-50 text-red-700')}>
      <ItemCells sku={row.sku} name={row.name} isFailed={row.isFailed} />
      {row.cells.map((cell, i) => (
        <Fragment key={periods[i].key}>
          <MovementCells subtotalOf={columnOf(cell)} isExcluded={cell.isExcluded} periodIndex={i} />
        </Fragment>
      ))}
    </tr>
  )
}

type MovementColumn = (typeof MOVEMENT_COLUMNS)[number]['key']

// One column of an item or of the totals row, in the shape of a subtotal. Only
// the subtotals of groups say how many items have no cost.
const columnOf = ({ units, dollars }: Pick<MovementRow, 'units' | 'dollars'>) =>
  (key: MovementColumn): Subtotal => ({ units: units[key], dollars: dollars[key], noCostItems: 0 })

// The six cells of one period: units, with the dollars below them
function MovementCells({ subtotalOf, isExcluded, periodIndex }: {
  subtotalOf: (column: MovementColumn) => Subtotal
  isExcluded: boolean
  periodIndex: number
}) {
  return (
    <>
      {MOVEMENT_COLUMNS.map(({ key }, i) => {
        const { units, dollars, noCostItems } = subtotalOf(key)
        const isBalance = key === 'opening' || key === 'closing'
        // These two can go either way, so they always show a plus or minus sign
        const showSign = key === 'adjustments' || key === 'costChange'
        return (
          <td key={key} className={cn(NUMBER_CELL, i === 0 && groupStart(periodIndex))}>
            <div>
              {/* A cost change moves no units. The space keeps its dollars in line. */}
              {key === 'costChange' ? '\u00a0'
                : isBalance ? <Units units={units} />
                : formatUnits(units, showSign)}
            </div>
            <div className="text-xs font-normal">
              <Amount amount={dollars} isExcluded={isExcluded}
                      format={(amount) => formatDollars(amount, showSign)} />
            </div>
            <NoCostNote dollars={dollars} noCostItems={noCostItems} />
          </td>
        )
      })}
    </>
  )
}

function PeriodNotes({ period }: { period: MovementPeriod }) {
  const { lines, warning } = movementNotes(period)
  return (
    <div className="space-y-1">
      <p className="font-medium text-slate-800">{period.name}</p>
      {lines.map((line, i) => <p key={i}>{line}</p>)}
      {warning !== null && <p className="text-amber-700">{warning}</p>}
    </div>
  )
}

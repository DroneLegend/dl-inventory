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
  groupStart,
  ItemCells,
  ItemHeadings,
  NoItemsRow,
  NUMBER_CELL,
  ReportTitle,
  SubHeading,
  TableBox,
  TotalCells,
  Units,
} from '@/components/reports/table-parts'
import { formatDollars, formatUnits } from '@/lib/inventory-value'
import {
  MOVEMENT_COLUMNS,
  type Difference,
  type MovementPeriod,
  type MovementView,
} from '@/lib/movement-view'
import type { MovementRow } from '@/lib/reports'
import { cn } from '@/lib/utils'

export default function MovementTable({ view, runAt }: {
  view: MovementView
  runAt: string // for example "Dec 24, 2026, 3:15 PM"
}) {
  const { periods, rows, hasFailures } = view
  const totalsFailed = periods.some((period) => period.failedTotals !== null)

  return (
    <section className="space-y-4">
      <ReportTitle title="Movement" runAt={runAt} />

      <p className="text-sm text-slate-700">
        Opening + Received - Used + Adjustments + Cost change = Closing
      </p>

      {hasFailures ? (
        <FailureBox>
          <p className="font-semibold">
            This report does not balance, so do not rely on the numbers in red. Each difference is
            Closing minus what the formula gives.
          </p>
          {periods.map((period) => (period.failedItems.length > 0 || period.failedTotals) && (
            <p key={period.key}>
              {`${period.name}: ${[
                ...period.failedItems.map((item) => `${item.sku} (${describeDifference(item)})`),
                ...(period.failedTotals ? [`totals row (${describeDifference(period.failedTotals)})`] : []),
              ].join(', ')}`}
            </p>
          ))}
        </FailureBox>
      ) : (
        <p className="text-sm text-green-700">Every item that could be checked balances.</p>
      )}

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

        <tbody>
          {rows.map((row) => (
            <tr key={row.itemId}
                className={cn('[&>*]:border-b [&>*]:border-slate-100', row.isFailed && 'bg-red-50 text-red-700')}>
              <ItemCells sku={row.sku} name={row.name} isFailed={row.isFailed} />
              {row.cells.map((cell, i) => (
                <Fragment key={periods[i].key}>
                  <MovementCells amounts={cell} isExcluded={cell.isExcluded} periodIndex={i} />
                </Fragment>
              ))}
            </tr>
          ))}
          {rows.length === 0 && <NoItemsRow span={2 + periods.length * MOVEMENT_COLUMNS.length} />}
        </tbody>

        <tfoot className={cn('font-semibold', totalsFailed ? 'bg-red-50 text-red-700' : 'bg-slate-50 text-slate-800')}>
          <tr className="[&>*]:border-t-2 [&>*]:border-t-slate-300">
            <TotalCells isFailed={totalsFailed} />
            {periods.map((period, i) => (
              <Fragment key={period.key}>
                <MovementCells amounts={period.totals} isExcluded={false} periodIndex={i} />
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

// The six cells of one period: units, with the dollars below them
function MovementCells({ amounts: { units, dollars }, isExcluded, periodIndex }: {
  amounts: Pick<MovementRow, 'units' | 'dollars'>
  isExcluded: boolean
  periodIndex: number
}) {
  return (
    <>
      {MOVEMENT_COLUMNS.map(({ key }, i) => {
        const isBalance = key === 'opening' || key === 'closing'
        // These two can go either way, so they always show a plus or minus sign
        const showSign = key === 'adjustments' || key === 'costChange'
        return (
          <td key={key} className={cn(NUMBER_CELL, i === 0 && groupStart(periodIndex))}>
            <div>
              {/* A cost change moves no units. The space keeps its dollars in line. */}
              {key === 'costChange' ? '\u00a0'
                : isBalance ? <Units units={units[key]} />
                : formatUnits(units[key], showSign)}
            </div>
            <div className="text-xs font-normal">
              <Amount amount={dollars[key]} isExcluded={isExcluded}
                      format={(amount) => formatDollars(amount, showSign)} />
            </div>
          </td>
        )
      })}
    </>
  )
}

// Example: "units +5, dollars -$12.00"
function describeDifference({ units, dollars }: Difference): string {
  return [
    ...(units !== null ? [`units ${formatUnits(units, true)}`] : []),
    ...(dollars !== null ? [`dollars ${formatDollars(dollars, true)}`] : []),
  ].join(', ')
}

// "1 item", "2 items"
const countItems = (count: number) => `${count} ${count === 1 ? 'item' : 'items'}`
// " (ABC-001, ABC-002)", or nothing without SKUs
const listSkus = (skus: string[]) => (skus.length > 0 ? ` (${skus.join(', ')})` : '')

function PeriodNotes({ period }: { period: MovementPeriod }) {
  const { name, noCostItems, noCostSkus, excludedItems, excludedSkus, firstCostSkus, explainedDifference } = period
  return (
    <div className="space-y-1">
      <p className="font-medium text-slate-800">{name}</p>
      <p>
        {`${countItems(noCostItems)} left out of at least one dollar total, because of no cost${listSkus(noCostSkus)}.`}
      </p>
      <p>
        {`${countItems(excludedItems)} with stock or activity excluded from all dollar totals${listSkus(excludedSkus)}.`}
      </p>
      <p>
        {`${countItems(firstCostSkus.length)} with dollars not checked, because the first cost came during the period${listSkus(firstCostSkus)}.`}
        {firstCostSkus.length > 0 && ' The dollars from before that cost are not known.'}
      </p>
      {explainedDifference !== null && (
        <p className="text-amber-700">
          {`The dollar totals do not add up, because the items with no cost are missing from some of them. Closing differs from the formula by ${formatDollars(explainedDifference, true)}.`}
        </p>
      )}
    </div>
  )
}

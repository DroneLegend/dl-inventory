// -----------------------------------------------------------------------------
// Inventory Value Table
// -----------------------------------------------------------------------------
// One row for each item: units, unit cost and value at the end of each period or
// date, then the change from the first to the last. Everything is worked out in
// lib/inventory-value.ts. This file only shows it.
// -----------------------------------------------------------------------------

import { Fragment } from 'react'
import {
  Amount,
  ColumnHeadings,
  FailureBox,
  GROUP_START,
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
import { formatUnitCost } from '@/lib/costs'
import {
  formatDollars,
  formatPercent,
  formatUnits,
  type Change,
  type ColumnNotes,
  type ValueColumn,
  type ValueView,
} from '@/lib/inventory-value'
import { cn } from '@/lib/utils'

export default function InventoryValueTable({ columns, view, runAt }: {
  columns: ValueColumn[]
  view: ValueView
  runAt: string // for example "Dec 24, 2026, 3:15 PM"
}) {
  const { rows, totalChange, notes, partlyKnownSkus } = view
  const first = columns[0]
  const last = columns[columns.length - 1]
  const hasFailures = notes.some((note) => note.failedSkus.length > 0)

  return (
    <section className="space-y-4">
      <ReportTitle title="Inventory value" runAt={runAt} />

      {hasFailures && (
        <FailureBox>
          <p className="font-semibold">
            This report does not balance. The movements of these items do not add up to their closing
            balance, so do not rely on their numbers.
          </p>
          {columns.map((column, i) => notes[i].failedSkus.length > 0 && (
            <p key={column.key}>{`${column.name}: ${notes[i].failedSkus.join(', ')}`}</p>
          ))}
        </FailureBox>
      )}

      <TableBox label="Inventory value table">
        <thead className="sticky top-0 z-20">
          <tr>
            <ItemHeadings />
            <ColumnHeadings columns={columns} span={3} />
            {totalChange && (
              <th colSpan={3} scope="colgroup"
                  className={cn(GROUP_START, 'bg-slate-100 px-3 pt-2 text-center font-normal whitespace-nowrap')}>
                <span className="block font-semibold text-slate-800">Change</span>
                <span className="block text-xs text-slate-500">{`From: ${first.name}`}</span>
                <span className="block text-xs text-slate-500">{`To: ${last.name}`}</span>
              </th>
            )}
          </tr>
          <tr>
            {columns.map((column, i) => (
              <Fragment key={column.key}>
                <SubHeading className={cn(groupStart(i), 'bg-slate-50')}>Units</SubHeading>
                <SubHeading className="bg-slate-50">Unit cost</SubHeading>
                <SubHeading className="bg-slate-50">Value</SubHeading>
              </Fragment>
            ))}
            {totalChange && (
              <>
                <SubHeading className={cn(GROUP_START, 'bg-slate-100')}>Units</SubHeading>
                <SubHeading className="bg-slate-100">Value</SubHeading>
                <SubHeading className="bg-slate-100">Value %</SubHeading>
              </>
            )}
          </tr>
        </thead>

        <tbody>
          {rows.map((row) => (
            <tr key={row.itemId} className="[&>*]:border-b [&>*]:border-slate-100">
              <ItemCells sku={row.sku} name={row.name} />
              {row.cells.map((cell, i) => (
                <Fragment key={columns[i].key}>
                  <td className={cn(NUMBER_CELL, groupStart(i))}><Units units={cell.units} /></td>
                  <td className={NUMBER_CELL}>
                    <Amount amount={cell.unitCost} isExcluded={cell.isExcluded} format={formatUnitCost} />
                  </td>
                  <td className={NUMBER_CELL}>
                    <Amount amount={cell.value} isExcluded={cell.isExcluded} format={formatDollars} />
                  </td>
                </Fragment>
              ))}
              {row.change && <ChangeCells change={row.change} isExcluded={row.isExcluded} />}
            </tr>
          ))}
          {rows.length === 0 && <NoItemsRow span={2 + columns.length * 3 + (totalChange ? 3 : 0)} />}
        </tbody>

        <tfoot className="font-semibold text-slate-800">
          <tr className="[&>*]:border-t-2 [&>*]:border-t-slate-300">
            <TotalCells />
            {columns.map((column, i) => (
              <Fragment key={column.key}>
                <td className={cn(NUMBER_CELL, groupStart(i), 'bg-slate-50')}><Units units={column.totals.units} /></td>
                <td className={cn(NUMBER_CELL, 'bg-slate-50')} />
                <td className={cn(NUMBER_CELL, 'bg-slate-50')}>{formatDollars(column.totals.value)}</td>
              </Fragment>
            ))}
            {totalChange && <ChangeCells change={totalChange} isExcluded={false} />}
          </tr>
        </tfoot>
      </TableBox>

      {/* What the dollar totals leave out */}
      <div className="space-y-1 text-sm text-slate-600">
        {columns.map((column, i) => (
          <p key={column.key}>
            <span className="font-medium text-slate-800">{column.name}: </span>
            {describeLeftOut(notes[i])}
          </p>
        ))}
        {partlyKnownSkus.length > 0 && (
          <p className="text-amber-700">
            {`The change in total value is not only a change in stock. These items have a known value in only one of ${first.name} and ${last.name}: ${partlyKnownSkus.join(', ')}.`}
          </p>
        )}
      </div>
    </section>
  )
}

// ---- Pieces ------------------------------------------------------------------

// The three cells at the end of a row
function ChangeCells({ change, isExcluded }: { change: Change; isExcluded: boolean }) {
  return (
    <>
      <td className={cn(NUMBER_CELL, GROUP_START, 'bg-slate-50')}>{formatUnits(change.units, true)}</td>
      <td className={cn(NUMBER_CELL, 'bg-slate-50')}>
        <Amount amount={change.value} isExcluded={isExcluded} format={(value) => formatDollars(value, true)} />
      </td>
      <td className={cn(NUMBER_CELL, 'bg-slate-50')}>{formatPercent(change.percent)}</td>
    </>
  )
}

// Example: "1 item has no cost (ABC-001). 1 item with stock or activity is
// excluded (MKT-002). They are not in the dollar totals."
function describeLeftOut({ noCostItems, noCostSkus, excludedSkus }: ColumnNotes): string {
  const noCost =
    noCostItems === 0
      ? '0 items have no cost.'
      : `${noCostItems} ${noCostItems === 1 ? 'item has' : 'items have'} no cost (${noCostSkus.join(', ')}).`
  const excluded =
    excludedSkus.length === 0
      ? '0 items with stock or activity are excluded.'
      : `${excludedSkus.length} ${excludedSkus.length === 1 ? 'item' : 'items'} with stock or activity ${excludedSkus.length === 1 ? 'is' : 'are'} excluded (${excludedSkus.join(', ')}).`
  const count = noCostItems + excludedSkus.length
  if (count === 0) return `${noCost} ${excluded}`
  return `${noCost} ${excluded} ${count === 1 ? 'It is' : 'They are'} not in the dollar totals.`
}

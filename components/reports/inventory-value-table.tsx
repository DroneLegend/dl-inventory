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
import { formatUnitCost } from '@/lib/costs'
import {
  formatDollars,
  formatPercent,
  formatUnits,
  type Change,
  type ValueColumn,
  type ValueRow,
  type ValueView,
} from '@/lib/inventory-value'
import type { Grouped, ValueGroup } from '@/lib/report-groups'
import { describeLeftOut, groupFailures, partlyKnownNote, valueFailures } from '@/lib/report-notes'
import { cn } from '@/lib/utils'

export default function InventoryValueTable({ columns, view, grouped, runAt }: {
  columns: ValueColumn[]
  view: ValueView
  grouped?: Grouped<ValueGroup> // only when the rows are in groups
  runAt: string // for example "Dec 24, 2026, 3:15 PM"
}) {
  const { rows, totalChange, notes } = view
  const first = columns[0]
  const last = columns[columns.length - 1]
  const failures = valueFailures(columns, view)
  const groupProblems = groupFailures(grouped?.problems ?? [])
  const partlyKnown = partlyKnownNote(columns, view)
  const numberColumns = columns.length * 3 + (totalChange ? 3 : 0)

  return (
    <section className="space-y-4">
      <ReportTitle title="Inventory value" runAt={runAt} />

      {failures.length > 0 && <FailureBox lines={failures} />}
      {groupProblems.length > 0 && <FailureBox lines={groupProblems} />}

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

        {grouped && rows.length > 0 ? (
          grouped.groups.map((group) => (
            <tbody key={group.key}>
              <GroupHeadingRow name={group.name} span={numberColumns} />
              {group.rows.map((row) => <ItemRow key={row.itemId} row={row} columns={columns} />)}
              <SubtotalRow name={group.name}>
                {group.cells.map(({ units, dollars, noCostItems }, i) => (
                  <Fragment key={columns[i].key}>
                    <td className={cn(NUMBER_CELL, groupStart(i))}><Units units={units} /></td>
                    <td className={NUMBER_CELL} />
                    <td className={NUMBER_CELL}>
                      <Amount amount={dollars} isExcluded={group.isExcluded} format={formatDollars} />
                      <NoCostNote dollars={dollars} noCostItems={noCostItems} />
                    </td>
                  </Fragment>
                ))}
                {group.change && (
                  <ChangeCells change={group.change.change} isExcluded={group.isExcluded}
                               noCostItems={group.change.noCostItems} />
                )}
              </SubtotalRow>
            </tbody>
          ))
        ) : (
          <tbody>
            {rows.map((row) => <ItemRow key={row.itemId} row={row} columns={columns} />)}
            {rows.length === 0 && <NoItemsRow span={2 + numberColumns} />}
          </tbody>
        )}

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
        {partlyKnown !== null && <p className="text-amber-700">{partlyKnown}</p>}
      </div>
    </section>
  )
}

// ---- Pieces ------------------------------------------------------------------

// One item, with every period or date
function ItemRow({ row, columns }: { row: ValueRow; columns: ValueColumn[] }) {
  return (
    <tr className="[&>*]:border-b [&>*]:border-slate-100">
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
  )
}

// The three cells at the end of a row
function ChangeCells({ change, isExcluded, noCostItems = 0 }: {
  change: Change
  isExcluded: boolean
  noCostItems?: number // only for the subtotal of a group
}) {
  return (
    <>
      <td className={cn(NUMBER_CELL, GROUP_START, 'bg-slate-50')}>{formatUnits(change.units, true)}</td>
      <td className={cn(NUMBER_CELL, 'bg-slate-50')}>
        <Amount amount={change.value} isExcluded={isExcluded} format={(value) => formatDollars(value, true)} />
        <NoCostNote dollars={change.value} noCostItems={noCostItems} />
      </td>
      <td className={cn(NUMBER_CELL, 'bg-slate-50')}>{formatPercent(change.percent)}</td>
    </>
  )
}

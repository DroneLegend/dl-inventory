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
  ItemCells,
  ItemHeadings,
  NoCostNote,
  NoItemsRow,
  NUMBER_CELL,
  PeriodCells,
  PeriodSubHeadings,
  ReportTitle,
  SubHeading,
  SubtotalRow,
  TableBox,
  TotalCells,
  TransactionsLink,
  Units,
  type FormatAmount,
  type SortLink,
} from '@/components/reports/table-parts'
import { formatUnitCost } from '@/lib/costs'
import {
  formatPercent,
  formatUnits,
  type Change,
  type DollarDecimals,
  type ValueColumn,
  type ValueRow,
  type ValueView,
} from '@/lib/inventory-value'
import { columnLabel, isChangeColumn, type ColumnKey, type Layout } from '@/lib/report-columns'
import type { Grouped, ValueGroup } from '@/lib/report-groups'
import type { ReportLinks } from '@/lib/report-links'
import { describeLeftOut, groupFailures, partlyKnownNote, valueFailures } from '@/lib/report-notes'
import { cn } from '@/lib/utils'

// The heading "Change" stands above these, so their own names are shorter
const CHANGE_LABELS: Record<string, string> = {
  changeUnits: 'Units', changeValue: 'Value', changePercent: 'Value %',
}

export default function InventoryValueTable({ columns, view, layout, grouped, links, sortLink, runAt, formatAmount, decimals }: {
  columns: ValueColumn[]
  view: ValueView
  layout: Layout
  grouped?: Grouped<ValueGroup> // only when the rows are in groups
  links: ReportLinks
  sortLink: SortLink
  runAt: string // for example "Dec 24, 2026, 3:15 PM"
  formatAmount: FormatAmount
  decimals: DollarDecimals // for amounts inside a sentence
}) {
  const { rows, totals, totalChange, notes } = view
  const first = columns[0]
  const last = columns[columns.length - 1]
  const failures = valueFailures(columns, view)
  const groupProblems = groupFailures(grouped?.problems ?? [], decimals)
  const partlyKnown = partlyKnownNote(columns, view)
  // The columns of each period, and the change columns at the end
  const periodKeys = layout.columns.filter((key) => !isChangeColumn('value', key))
  const changeKeys = layout.columns.filter((key) => isChangeColumn('value', key))
  const numberColumns = columns.length * periodKeys.length + changeKeys.length

  const itemRow = (row: ValueRow) => (
    <ItemRow key={row.itemId} row={row} columns={columns} periodKeys={periodKeys} changeKeys={changeKeys} links={links}
             formatAmount={formatAmount} />
  )

  return (
    <section className="space-y-4">
      <ReportTitle title="Inventory value" runAt={runAt} />

      {failures.length > 0 && <FailureBox lines={failures} />}
      {groupProblems.length > 0 && <FailureBox lines={groupProblems} />}

      <TableBox label="Inventory value table">
        <thead className="sticky top-0 z-20">
          <tr>
            <ItemHeadings sortLink={sortLink} />
            <ColumnHeadings columns={columns} span={periodKeys.length} />
            {changeKeys.length > 0 && (
              <th colSpan={changeKeys.length} scope="colgroup"
                  className={cn(GROUP_START, 'bg-slate-100 px-3 pt-2 text-center font-normal whitespace-nowrap')}>
                <span className="block font-semibold text-slate-800">Change</span>
                <span className="block text-xs text-slate-500">{`From: ${first.name}`}</span>
                <span className="block text-xs text-slate-500">{`To: ${last.name}`}</span>
              </th>
            )}
          </tr>
          <tr>
            <PeriodSubHeadings periods={columns} keys={periodKeys} sortLink={sortLink}
                               labelOf={(key) => columnLabel('value', key)} />
            {changeKeys.map((key, i) => (
              <SubHeading key={key} label={CHANGE_LABELS[key]} period="Change" {...sortLink(key, null)}
                          className={cn(i === 0 && GROUP_START, 'bg-slate-100')} />
            ))}
          </tr>
        </thead>

        {grouped && rows.length > 0 ? (
          grouped.groups.map((group) => (
            <tbody key={group.key}>
              <GroupHeadingRow name={group.name} span={numberColumns} />
              {group.rows.map(itemRow)}
              <SubtotalRow name={group.name}>
                {group.cells.map(({ units, dollars, noCostItems }, i) => (
                  <PeriodCells key={columns[i].key} keys={periodKeys} periodIndex={i}>
                    {(key) => (
                      <TotalCell column={key} units={units} dollars={dollars} isExcluded={group.isExcluded}
                                 noCostItems={noCostItems} formatAmount={formatAmount} />
                    )}
                  </PeriodCells>
                ))}
                {group.change && (
                  <ChangeCells keys={changeKeys} change={group.change.change} isExcluded={group.isExcluded}
                               noCostItems={group.change.noCostItems} formatAmount={formatAmount} />
                )}
              </SubtotalRow>
            </tbody>
          ))
        ) : (
          <tbody>
            {rows.map(itemRow)}
            {rows.length === 0 && <NoItemsRow span={2 + numberColumns} />}
          </tbody>
        )}

        <tfoot className="font-semibold text-slate-800">
          <tr className="[&>*]:border-t-2 [&>*]:border-t-slate-300">
            <TotalCells />
            {columns.map((column, i) => (
              <PeriodCells key={column.key} keys={periodKeys} periodIndex={i} className="bg-slate-50">
                {(key) => (
                  <TotalCell column={key} units={column.totals.units} {...totals[i]} noCostItems={0} formatAmount={formatAmount} />
                )}
              </PeriodCells>
            ))}
            {totalChange && (
              <ChangeCells keys={changeKeys} change={totalChange}
                           isExcluded={totals.every((total) => total.isExcluded)} formatAmount={formatAmount} />
            )}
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

// One item, with every period or date. Units and value are links to the
// transactions through the end of the period.
function ItemRow({ row, columns, periodKeys, changeKeys, links, formatAmount }: {
  row: ValueRow
  columns: ValueColumn[]
  periodKeys: ColumnKey[]
  changeKeys: ColumnKey[]
  links: ReportLinks
  formatAmount: FormatAmount
}) {
  return (
    <tr className="[&>*]:border-b [&>*]:border-slate-100">
      <ItemCells sku={row.sku} name={row.name} />
      {row.cells.map((cell, i) => {
        const href = links.balance(row.itemId, i)
        const about = (key: ColumnKey) =>
          `${row.sku}, ${columnLabel('value', key).toLowerCase()}, through the end of ${columns[i].name}`
        return (
          <PeriodCells key={columns[i].key} keys={periodKeys} periodIndex={i}>
            {(key) => {
              if (key === 'unitCost') {
                return <Amount amount={cell.unitCost} isExcluded={cell.isExcluded} format={formatUnitCost} />
              }
              if (key === 'units') {
                return (
                  <TransactionsLink href={href} value={formatUnits(cell.units)} about={about(key)}>
                    <Units units={cell.units} />
                  </TransactionsLink>
                )
              }
              const value = <Amount amount={cell.value} isExcluded={cell.isExcluded} format={formatAmount} />
              // "No cost" and "Excluded" are not links
              return cell.value === null || cell.isExcluded ? value : (
                <TransactionsLink href={href} value={formatAmount(cell.value)} about={about(key)}>{value}</TransactionsLink>
              )
            }}
          </PeriodCells>
        )
      })}
      {row.change && <ChangeCells keys={changeKeys} change={row.change} isExcluded={row.isExcluded} formatAmount={formatAmount} />}
    </tr>
  )
}

// One number of a subtotal or the total. The unit cost stays empty, because
// different items are mixed.
function TotalCell({ column, units, dollars, isExcluded, noCostItems, formatAmount }: {
  column: ColumnKey
  units: number
  dollars: number | null
  isExcluded: boolean
  noCostItems: number // only for a subtotal
  formatAmount: FormatAmount
}) {
  if (column === 'unitCost') return null
  if (column === 'units') return <Units units={units} />
  return (
    <>
      <Amount amount={dollars} isExcluded={isExcluded} format={formatAmount} />
      <NoCostNote dollars={dollars} noCostItems={noCostItems} />
    </>
  )
}

// The change columns at the end of a row
function ChangeCells({ keys, change, isExcluded, noCostItems = 0, formatAmount }: {
  keys: ColumnKey[]
  change: Change
  isExcluded: boolean
  noCostItems?: number // only for the subtotal of a group
  formatAmount: FormatAmount
}) {
  return (
    <>
      {keys.map((key, i) => (
        <td key={key} className={cn(NUMBER_CELL, i === 0 && GROUP_START, 'bg-slate-50')}>
          {key === 'changeUnits' && formatUnits(change.units, true)}
          {key === 'changeValue' && (
            <>
              <Amount amount={change.value} isExcluded={isExcluded} format={(value) => formatAmount(value, true)} />
              <NoCostNote dollars={change.value} noCostItems={noCostItems} />
            </>
          )}
          {key === 'changePercent' && formatPercent(change.percent)}
        </td>
      ))}
    </>
  )
}

// -----------------------------------------------------------------------------
// Inventory Value Table
// -----------------------------------------------------------------------------
// One row for each item: units, unit cost and value at the end of each period or
// date, then the change from the first to the last. Everything is worked out in
// lib/inventory-value.ts. This file only shows it.
//
// How a missing dollar value looks:
//   $0.00      a known value of zero
//   No cost    there are units without a known cost
//   Excluded   the item is left out of inventory value
// -----------------------------------------------------------------------------

import { Fragment } from 'react'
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

// SKU and name stay in view while the table scrolls sideways. The name starts
// where the SKU ends, so both have a fixed width (w-28 and left-28 match).
// Each fixed cell needs its own solid background, or numbers would show through.
// On a phone they scroll along, because they would cover the whole table.
const SKU_CELL = 'md:sticky left-0 z-10 p-0 text-left'
const NAME_CELL = 'md:sticky left-28 z-10 p-0 text-left border-r border-slate-200'
const SKU_BOX = 'w-28 px-3 break-words'
const NAME_BOX = 'w-52 px-3 break-words'

const HEAD_TEXT = 'text-xs font-semibold uppercase tracking-wide text-slate-500'
const NUMBER_CELL = 'px-3 py-2 text-right tabular-nums whitespace-nowrap'
// The line on the left of each period. The first one already has the line on the
// right of the name.
const GROUP_START = 'border-l border-slate-200'
const groupStart = (index: number) => (index === 0 ? '' : GROUP_START)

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
      <div>
        <h3 className="text-lg font-semibold text-slate-800">Inventory value</h3>
        <p className="text-sm text-slate-500">{`Report run ${runAt}, Eastern time.`}</p>
      </div>

      {/* Numbers that do not add up must never go unnoticed */}
      {hasFailures && (
        <div role="alert" className="rounded-xl border border-red-300 bg-red-50 px-4 py-3 space-y-1 text-sm text-red-700">
          <p className="font-semibold">
            This report does not balance. The movements of these items do not add up to their closing
            balance, so do not rely on their numbers.
          </p>
          {columns.map((column, i) => notes[i].failedSkus.length > 0 && (
            <p key={column.key}>{`${column.name}: ${notes[i].failedSkus.join(', ')}`}</p>
          ))}
        </div>
      )}

      <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        {/* The table scrolls in its own box, so the headings stay in view too */}
        <div role="region" aria-label="Inventory value table" tabIndex={0} className="max-h-[75vh] overflow-auto">
          {/* Separate borders, because shared ones do not move with fixed cells */}
          <table className="min-w-full w-max border-separate border-spacing-0 text-sm">
            <thead className="sticky top-0 z-20">
              <tr>
                <th rowSpan={2} scope="col" className={cn(SKU_CELL, HEAD_TEXT, 'bg-slate-50 border-b border-slate-200 align-bottom')}>
                  <div className={cn(SKU_BOX, 'py-2')}>SKU</div>
                </th>
                <th rowSpan={2} scope="col" className={cn(NAME_CELL, HEAD_TEXT, 'bg-slate-50 border-b align-bottom')}>
                  <div className={cn(NAME_BOX, 'py-2')}>Name</div>
                </th>
                {columns.map((column, i) => (
                  <th key={column.key} colSpan={3} scope="colgroup"
                      className={cn(groupStart(i), 'bg-slate-50 px-3 pt-2 text-center font-normal whitespace-nowrap')}>
                    <span className="font-semibold text-slate-800">{column.name}</span>
                    <span className="text-slate-500">
                      {`${column.dates ? `, ${column.dates}` : ''}${column.isToDate ? ', to date' : ''}`}
                    </span>
                  </th>
                ))}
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
                  <td className={cn(SKU_CELL, 'bg-white')}>
                    <div className={cn(SKU_BOX, 'py-2 font-mono text-xs text-slate-500')}>{row.sku}</div>
                  </td>
                  <th scope="row" className={cn(NAME_CELL, 'bg-white font-medium text-slate-800')}>
                    <div className={cn(NAME_BOX, 'py-2')}>{row.name}</div>
                  </th>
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
              {rows.length === 0 && (
                <tr>
                  <td colSpan={2 + columns.length * 3 + (totalChange ? 3 : 0)}
                      className="px-3 py-8 text-center text-slate-400">
                    There are no items to show.
                  </td>
                </tr>
              )}
            </tbody>

            <tfoot className="font-semibold text-slate-800">
              <tr className="[&>*]:border-t-2 [&>*]:border-t-slate-300">
                <th scope="row" className={cn(SKU_CELL, 'bg-slate-50')}>
                  <div className={cn(SKU_BOX, 'py-3')}>Total</div>
                </th>
                <td className={cn(NAME_CELL, 'bg-slate-50')}><div className={NAME_BOX} /></td>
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
          </table>
        </div>
      </div>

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

function SubHeading({ className, children }: { className: string; children: React.ReactNode }) {
  return (
    <th scope="col" className={cn(HEAD_TEXT, 'border-b border-b-slate-200 px-3 py-2 text-right whitespace-nowrap', className)}>
      {children}
    </th>
  )
}

// A number of units. Stock below zero is red and says so in words.
function Units({ units }: { units: number }) {
  if (units >= 0) return <>{formatUnits(units)}</>
  return (
    <span className="font-semibold text-red-600">
      <span className="mr-1.5 rounded bg-red-100 px-1.5 py-0.5 text-xs font-medium">Negative stock</span>
      {formatUnits(units)}
    </span>
  )
}

// A dollar amount, or why there is none
function Amount({ amount, isExcluded, format }: {
  amount: number | null
  isExcluded: boolean
  format: (amount: number) => string
}) {
  if (isExcluded) return <span className="italic text-slate-400">Excluded</span>
  if (amount === null) return <span className="font-medium text-amber-700">No cost</span>
  return <>{format(amount)}</>
}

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

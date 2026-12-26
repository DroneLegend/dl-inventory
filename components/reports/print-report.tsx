// -----------------------------------------------------------------------------
// Print Report
// -----------------------------------------------------------------------------
// Shows a report for paper. What stands where is worked out in
// lib/report-print.ts, and the look is in app/(print)/reports/print/print.css.
// -----------------------------------------------------------------------------

import { Fragment } from 'react'
import type { DollarDecimals } from '@/lib/inventory-value'
import {
  isBelowZero, NEGATIVE_STOCK, printText, type PrintColumn, type PrintLayout, type PrintLine, type PrintPart,
  type PrintRow,
} from '@/lib/report-print'
import { cn } from '@/lib/utils'

export default function PrintReport({ layout: { above, parts, blocks, below }, decimals, roundingNote }: {
  layout: PrintLayout
  decimals: DollarDecimals
  roundingNote: string | null
}) {
  return (
    <>
      {above.map((line, i) => <Line key={i} line={line} />)}
      {parts.map((part, i) => <PartTable key={i} part={part} blocks={blocks} decimals={decimals} />)}
      <div className="print-below">
        {roundingNote !== null && <p>{roundingNote}</p>}
        {below.map((line, i) => <Line key={i} line={line} />)}
      </div>
    </>
  )
}

function Line({ line: { type, text } }: { line: PrintLine }) {
  if (type === 'title') return <h1>{text}</h1>
  return <p className={type === 'text' ? undefined : `print-${type}`}>{text}</p>
}

function PartTable({ part: { label, names, groups }, blocks, decimals }: {
  part: PrintPart
  blocks: PrintRow[][]
  decimals: DollarDecimals
}) {
  const columns = [...names, ...groups.flatMap((group) => group.columns)]
  const width = columns.reduce((total, column) => total + column.width, 0)

  const renderCell = (row: PrintRow, column: PrintColumn, isNumber: boolean, isStart: boolean) => {
    const cell = row.cells[column.position] ?? null
    return (
      <td key={column.position} className={cn(
        isNumber && 'print-number', isStart && 'print-start',
        // "No cost", "Excluded" and "n/a" stand out from the numbers
        isNumber && cell?.kind === 'text' && 'print-word'
      )}>
        {printText(cell, decimals)}
        {column.isStock && isBelowZero(cell) && <span className="print-negative">{NEGATIVE_STOCK}</span>}
      </td>
    )
  }

  return (
    <table className="print-table" style={{ width: `${width}pt` }}>
      <colgroup>
        {columns.map((column) => <col key={column.position} style={{ width: `${column.width}pt` }} />)}
      </colgroup>
      <thead>
        {/* Inside the headings, so it is repeated on every page as well */}
        {label !== null && (
          <tr><th colSpan={columns.length} className="print-part">{label}</th></tr>
        )}
        <tr>
          {names.map((column) => <th key={column.position} rowSpan={2} scope="col">{column.label}</th>)}
          {groups.map((group, i) => (
            <th key={i} colSpan={group.columns.length} scope="colgroup" className="print-group print-start">{group.name}</th>
          ))}
        </tr>
        <tr>
          {groups.map((group, i) => (
            <Fragment key={i}>
              {group.columns.map((column, j) => (
                <th key={column.position} scope="col" className={cn('print-number', j === 0 && 'print-start')}>{column.label}</th>
              ))}
            </Fragment>
          ))}
        </tr>
      </thead>
      {blocks.map((rows, i) => (
        // A block is never divided over two pages
        <tbody key={i}>
          {rows.map((row, j) => row.type === 'section' ? (
            <tr key={j}>
              <th colSpan={columns.length} className="print-section">{printText(row.cells[0], decimals)}</th>
            </tr>
          ) : (
            <tr key={j} className={cn(row.type === 'total' && 'print-total', row.type === 'line' && 'print-line')}>
              {names.map((column) => renderCell(row, column, false, false))}
              {groups.map((group, k) => (
                <Fragment key={k}>
                  {group.columns.map((column, l) => renderCell(row, column, true, l === 0))}
                </Fragment>
              ))}
            </tr>
          ))}
        </tbody>
      ))}
    </table>
  )
}

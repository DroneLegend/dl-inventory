'use client'

// -----------------------------------------------------------------------------
// Sort Button
// -----------------------------------------------------------------------------
// The name of a column as a button. A click changes only the sorting in the page
// address, and the server then sorts the report. The address was worked out on
// the server, so choices in the form that were not run yet are not used.
// -----------------------------------------------------------------------------

import { useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { ArrowDown, ArrowUp } from 'lucide-react'
import type { SortDirection } from '@/lib/report-sort'
import { cn } from '@/lib/utils'

export default function SortButton({ label, period, href, direction }: {
  label: string
  period: string | null // its name, for a column that is repeated for each period
  href: string // where a click goes
  direction: SortDirection | null // how it is sorted now
}) {
  const router = useRouter()
  const [isPending, startTransition] = useTransition()
  const Arrow = direction === 'asc' ? ArrowUp : ArrowDown
  return (
    <button
      type="button"
      aria-label={`${label}${period !== null ? `, ${period}` : ''}, sort`}
      // Stay at the table instead of jumping to the top of the page
      onClick={() => startTransition(() => router.push(href, { scroll: false }))}
      className={cn(
        'inline-flex items-center gap-1 rounded uppercase tracking-wide outline-none hover:text-brand-navy hover:underline focus-visible:ring-2 focus-visible:ring-ring',
        isPending && 'opacity-50'
      )}
    >
      {label}
      {direction !== null && <Arrow aria-hidden className="h-3 w-3 shrink-0" />}
    </button>
  )
}

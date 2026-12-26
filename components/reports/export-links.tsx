'use client'

// -----------------------------------------------------------------------------
// Export Links
// -----------------------------------------------------------------------------
// Two links that look like buttons. They download the report that is on the
// screen. The page passes in the addresses, so choices in the form that were
// not run yet have no effect.
//
// They are plain <a> links on purpose: a Next.js <Link> could load the file
// before anyone clicks. This file runs in the browser only because the button
// styles do.
// -----------------------------------------------------------------------------

import { Download } from 'lucide-react'
import { buttonVariants } from '@/components/ui/button'
import { cn } from '@/lib/utils'

// cn() settles the border: without it, the outline would be invisible
const LINK_CLASS = cn(buttonVariants({ variant: 'outline' }))

export default function ExportLinks({ xlsxHref, csvHref }: { xlsxHref: string; csvHref: string }) {
  return (
    <div className="flex flex-wrap gap-2">
      <a href={xlsxHref} className={LINK_CLASS}>
        <Download aria-hidden />
        Export to Excel
      </a>
      <a href={csvHref} className={LINK_CLASS}>
        <Download aria-hidden />
        Export to CSV
      </a>
    </div>
  )
}

'use client'

// -----------------------------------------------------------------------------
// Print Button
// -----------------------------------------------------------------------------
// Opens the print window of the browser. It never opens by itself.
// -----------------------------------------------------------------------------

import { Printer } from 'lucide-react'
import { Button } from '@/components/ui/button'

export default function PrintButton() {
  return (
    <Button type="button" onClick={() => window.print()}>
      <Printer aria-hidden />
      Print
    </Button>
  )
}

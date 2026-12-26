'use client'

// -----------------------------------------------------------------------------
// Opening and Closing Report Lines
// -----------------------------------------------------------------------------
// The only part of the COGS table that runs in the browser. It remembers which
// lines are open. The rows themselves are made on the server and passed in.
// -----------------------------------------------------------------------------

import { createContext, useContext, useState } from 'react'
import { ChevronRight } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

type OpenLines = {
  openKeys: string[]
  setOpenKeys: React.Dispatch<React.SetStateAction<string[]>>
}
const OpenLinesContext = createContext<OpenLines | null>(null)

function useOpenLines(): OpenLines {
  const context = useContext(OpenLinesContext)
  if (context === null) throw new Error('This must be inside <OpenLinesProvider>.')
  return context
}

// Goes around the buttons and the table. All lines start closed.
export function OpenLinesProvider({ children }: { children: React.ReactNode }) {
  const [openKeys, setOpenKeys] = useState<string[]>([])
  return (
    <OpenLinesContext.Provider value={{ openKeys, setOpenKeys }}>{children}</OpenLinesContext.Provider>
  )
}

export function OpenCloseAllButtons({ lineKeys }: { lineKeys: string[] }) {
  const { openKeys, setOpenKeys } = useOpenLines()
  return (
    <div className="flex gap-2">
      <Button type="button" variant="outline" disabled={openKeys.length === lineKeys.length}
              onClick={() => setOpenKeys(lineKeys)}>
        Open all
      </Button>
      <Button type="button" variant="outline" disabled={openKeys.length === 0}
              onClick={() => setOpenKeys([])}>
        Close all
      </Button>
    </div>
  )
}

// The button on a line's own row. It is a real button, so Tab, Enter and Space work.
export function LineButton({ lineKey, children }: { lineKey: string; children: React.ReactNode }) {
  const { openKeys, setOpenKeys } = useOpenLines()
  const isOpen = openKeys.includes(lineKey)
  return (
    <button
      type="button"
      aria-expanded={isOpen}
      onClick={() => setOpenKeys((keys) =>
        keys.includes(lineKey) ? keys.filter((key) => key !== lineKey) : [...keys, lineKey]
      )}
      className="flex w-full items-center gap-1.5 rounded text-left outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
    >
      <ChevronRight aria-hidden className={cn('h-4 w-4 shrink-0 transition-transform', isOpen && 'rotate-90')} />
      <span className="min-w-0 break-words">{children}</span>
    </button>
  )
}

// The item rows of a line, only while it is open
export function LineItems({ lineKey, children }: { lineKey: string; children: React.ReactNode }) {
  const { openKeys } = useOpenLines()
  return openKeys.includes(lineKey) ? <>{children}</> : null
}

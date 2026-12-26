'use client'

// -----------------------------------------------------------------------------
// Saved Report Parts
// -----------------------------------------------------------------------------
// Shared by the list of saved reports and the buttons above the table: running
// an action and showing how it went.
// -----------------------------------------------------------------------------

import { useRouter } from 'next/navigation'
import { useState, useTransition } from 'react'

type Message = { text: string; isError: boolean }

// Runs one action at a time. `address` is that of the report on the screen,
// without the saved report. A message is only shown with the report it is about.
export function useReportAction(address: string) {
  const [stored, setStored] = useState<(Message & { address: string }) | null>(null)
  const message = stored?.address === address ? stored : null
  const setMessage = (next: Message | null) => setStored(next && { ...next, address })
  const [isPending, startTransition] = useTransition()
  const router = useRouter()

  // `done` returns the message to show after the action has worked
  function run<R extends { error: string | null }>(action: () => Promise<R>, done: (result: R) => string) {
    setMessage(null)
    // The page is loaded again after an action. Plain /reports would then jump to
    // a default that was just chosen, so give the page its complete address first.
    const isPlain = window.location.search === ''
    if (isPlain) window.history.replaceState(null, '', address)
    startTransition(async () => {
      try {
        const result = await action()
        // After the address was changed, the page does not load again by itself
        if (isPlain) router.refresh()
        setMessage(result.error !== null
          ? { text: result.error, isError: true }
          : { text: done(result), isError: false })
      } catch {
        // For example no connection. We cannot know whether it was saved.
        setMessage({ text: 'There was no answer from the server. Reload the page to see what was saved.', isError: true })
      }
    })
  }

  return { run, isPending, message, setMessage }
}

export function ActionMessage({ message }: { message: Message | null }) {
  if (message === null) return null
  return (
    <p
      role={message.isError ? 'alert' : 'status'}
      className={`text-sm break-words ${message.isError ? 'text-red-600' : 'text-green-700'}`}
    >
      {message.text}
    </p>
  )
}

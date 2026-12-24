// -----------------------------------------------------------------------------
// Item Description Helpers
// -----------------------------------------------------------------------------
// items.description stores structured text: "Source: Amazon | Some notes".
//
// Older descriptions also contain "Unit cost: $25.00". Cost now lives in its
// own tables, so that part is always dropped: it is never shown and never saved.
// -----------------------------------------------------------------------------

// Remove the old "Unit cost: $Y" text. Everything else is kept, including notes
// that merely mention the words, like "Unit cost includes shipping".
export function removeCostText(description: string | null): string {
  if (!description) return ''
  return description
    .replace(/Unit cost:\s*\$?\s*[\d,.]*/gi, '')
    .split('|')
    .map((part) => part.trim())
    .filter(Boolean)
    .join(' | ')
}

// Split a description into the source and the notes
export function parseDescription(description: string | null): { source: string; notes: string } {
  const text = removeCostText(description)
  const sourceMatch = text.match(/Source:\s*([^|]+)/)
  if (!sourceMatch) return { source: '', notes: text }

  const notes = text
    .replace(sourceMatch[0], '')
    .split('|')
    .map((part) => part.trim())
    .filter(Boolean)
    .join(' | ')
  return { source: sourceMatch[1].trim(), notes }
}

// Put the source and notes back together for saving
export function buildDescription(source: string, notes: string): string {
  const parts: string[] = []
  if (source.trim()) parts.push(`Source: ${source.trim()}`)
  if (notes.trim()) parts.push(notes.trim())
  return removeCostText(parts.join(' | '))
}

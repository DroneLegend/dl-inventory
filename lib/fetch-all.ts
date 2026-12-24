// -----------------------------------------------------------------------------
// Load Every Row of a Table
// -----------------------------------------------------------------------------
// Supabase returns at most 1,000 rows per request. This keeps asking for the
// next page until there is nothing left.
//
// Each page starts after the last id of the page before. That is safer than
// counting rows ("skip 1,000"), because a row added while we are loading cannot
// shift the pages and cause another row to be skipped or counted twice.
// -----------------------------------------------------------------------------

export const PAGE_SIZE = 1000

export async function fetchAllRows<T>(
  // Loads one page: rows ordered by id, after `afterId` (null = first page)
  loadPage: (afterId: string | null) => PromiseLike<{
    data: T[] | null
    error: { message: string } | null
  }>,
  getId: (row: T) => string
): Promise<T[]> {
  const rows: T[] = []
  let afterId: string | null = null

  // Stop only on an empty page. A short page is not proof of the end, because
  // the server's own limit could be lower than PAGE_SIZE.
  for (;;) {
    const { data, error }: Awaited<ReturnType<typeof loadPage>> = await loadPage(afterId)
    if (error) throw new Error(error.message)
    if (!data || data.length === 0) return rows
    for (const row of data) rows.push(row)
    afterId = getId(data[data.length - 1])
  }
}

// Tests for the small helpers the cost pages depend on. Run with: npm test

import { expect, it } from 'vitest'
import { fetchAllRows } from './fetch-all'
import { buildDescription, parseDescription, removeCostText } from './item-description'

it('loads every page of a table with more than 1,000 rows', async () => {
  const table = Array.from({ length: 2500 }, (_, i) => ({ id: String(i).padStart(5, '0') }))
  const rows = await fetchAllRows(
    async (afterId) => ({
      data: table.filter((r) => afterId === null || r.id > afterId).slice(0, 1000),
      error: null,
    }),
    (r) => r.id
  )
  expect(rows).toEqual(table)
})

it('reports a failed page instead of returning partial data', async () => {
  await expect(
    fetchAllRows(async () => ({ data: null, error: { message: 'offline' } }), () => '')
  ).rejects.toThrow('offline')
})

it('drops old cost text and keeps the source and notes', () => {
  const old = 'Source: Alibaba | Unit cost: $1,011.50 | Unit cost includes DDP shipping'
  expect(removeCostText(old)).toBe('Source: Alibaba | Unit cost includes DDP shipping')
  const { source, notes } = parseDescription(old)
  expect({ source, notes }).toEqual({ source: 'Alibaba', notes: 'Unit cost includes DDP shipping' })
  expect(buildDescription(source, notes)).toBe('Source: Alibaba | Unit cost includes DDP shipping')
  expect(parseDescription('Source: Amazon | Unit cost: $6')).toEqual({ source: 'Amazon', notes: '' })
  expect(parseDescription('Promotional clips')).toEqual({ source: '', notes: 'Promotional clips' })
  expect(parseDescription(null)).toEqual({ source: '', notes: '' })
})

import type { InventoryItem } from '@/lib/db/types'

import { joinNames } from '../_overview/lib'
import { capitalize, countWord, type Headline } from '../monitors/lib'

/**
 * Pure rules for the inventory screens: the headline, how the list is split,
 * and how stock is put into words. The low stock rule itself is the data
 * layer's (isLowStock: at or under the minimum); it is passed in here as a
 * count or a flag, so this module needs no database import.
 */

type Stock = Pick<InventoryItem, 'quantity' | 'min_stock'>

/** The same rule as isLowStock in the data layer, restated so this module
 * stays pure. tests/computers-pages.test.ts holds the two together. */
export function runningLow(item: Stock): boolean {
  return item.quantity <= item.min_stock
}

const NAMES_SHOWN = 3

/**
 * The inventory headline, from every item the org tracks (never the filtered
 * list, so a search cannot change what the page claims).
 */
export function inventoryHeadline(
  items: ReadonlyArray<Stock & Pick<InventoryItem, 'name'>>,
): Headline {
  const total = items.length
  if (total === 0) {
    return {
      title: 'Nothing tracked yet',
      accent: null,
      subtitle:
        'Track the physical things your team looks after: machines, printers, spare parts, cables, toner.',
    }
  }

  const low = items.filter(runningLow)
  if (low.length > 0) {
    const count = capitalize(countWord(low.length))
    const subtitle =
      low.length === 1
        ? `${low[0].name} is at or under its minimum stock.`
        : low.length <= NAMES_SHOWN
          ? `${joinNames(low.map((i) => i.name))} are at or under their minimum stock.`
          : `${count} of ${countWord(total)} items are at or under their minimum stock.`
    return {
      title: `${count} ${low.length === 1 ? 'is' : 'are'} running low`,
      accent: count,
      subtitle,
    }
  }

  return {
    title: 'Everything is in stock',
    accent: 'in stock',
    subtitle:
      total === 1
        ? 'Your one item is above its minimum stock.'
        : total === 2
          ? 'Both items are above their minimum stock.'
          : `All ${countWord(total)} items are above their minimum stock.`,
  }
}

/** Low items and the rest, each in the order the data layer gave. */
export function splitStock<T extends Stock>(items: readonly T[]): { low: T[]; stocked: T[] } {
  const low: T[] = []
  const stocked: T[] = []
  for (const item of items) (runningLow(item) ? low : stocked).push(item)
  return { low, stocked }
}

/** "5 on hand, minimum 2." */
export function stockSentence(item: Stock): string {
  return `${item.quantity} on hand, minimum ${item.min_stock}.`
}

/** The list address for a filter, with nothing in it that is not set. */
export function inventoryHref(filter: { q?: string; lowOnly?: boolean }): string {
  const params = new URLSearchParams()
  if (filter.lowOnly) params.set('low', '1')
  if (filter.q) params.set('q', filter.q)
  const s = params.toString()
  return s ? `/dashboard/inventory?${s}` : '/dashboard/inventory'
}

/**
 * What a filter is doing to the list, said above it, or null when nothing is
 * filtered. A filtered list that looked like the whole inventory would be a
 * quiet lie about what the office has.
 */
export function filterSentence(input: {
  q: string
  lowOnly: boolean
  shown: number
  total: number
}): string | null {
  const q = input.q.trim()
  if (q === '' && !input.lowOnly) return null
  const one = input.shown === 1
  const what = `${one ? 'item' : 'items'}${input.lowOnly ? ' running low' : ''}`
  const matching = q === '' ? '' : ` that ${one ? 'matches' : 'match'} “${q}”`
  if (input.shown === 0) return `No ${what}${matching}.`
  const count = one ? `the one ${what}` : `${input.shown} ${what}`
  return `Showing ${count}${matching}, out of ${input.total} tracked.`
}

import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

import {
  changedDay,
  inventoryHref,
  InventoryScreen,
  inventorySentence,
  inventoryView,
  StockChip,
} from '@/app/dashboard/inventory/ui'
import { sortInventory } from '@/lib/db/inventory'
import type { InventoryItem } from '@/lib/db/types'

// The inventory list, rendered the way the page renders it: no Clerk, no
// database, only the rows. These hold what a person would notice: the one
// sentence, the filter and its counts, which rows say Low, and a search box
// whose words are never cut off.

const NOW = Date.parse('2026-12-27T15:00:00Z')

const item = (over: Partial<InventoryItem> & Pick<InventoryItem, 'id' | 'name'>): InventoryItem => ({
  org_id: 'org',
  item_number: null,
  serial_number: null,
  location: null,
  quantity: 5,
  min_stock: 2,
  buy_url: null,
  notes: null,
  created_at: '2026-11-01T10:00:00Z',
  updated_at: '2026-12-23T18:00:00Z',
  ...over,
})

const ITEMS = sortInventory([
  item({ id: 'a', name: 'Keyboards', item_number: 'KB-001', location: 'IT cabinet' }),
  item({
    id: 'b',
    name: 'Black toner',
    quantity: 1,
    item_number: 'PRN-004',
    serial_number: 'CN12345678',
    location: 'Supply closet',
  }),
  item({ id: 'c', name: 'Label rolls', quantity: 2, serial_number: 'LR-77' }),
  item({ id: 'd', name: 'Headsets', quantity: 7, min_stock: 4 }),
])

const render = (over: Partial<Parameters<typeof InventoryScreen>[0]> = {}) =>
  renderToStaticMarkup(
    <InventoryScreen
      items={ITEMS}
      total={ITEMS.length}
      low={2}
      found={{ all: ITEMS.length, low: 2 }}
      q=""
      lowOnly={false}
      nowMs={NOW}
      timeZone="America/New_York"
      {...over}
    />,
  )

const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')
const rowOf = (html: string, name: string) =>
  html.match(new RegExp(`<tr[^>]*>(?:(?!</tr>).)*>${name}</a>.*?</tr>`))?.[0] ?? ''

describe('the sentence under Inventory', () => {
  it('reads right for none, one and many', () => {
    expect(inventorySentence({ total: 41, low: 3 })).toBe('3 of 41 items are running low.')
    expect(inventorySentence({ total: 12, low: 1 })).toBe('1 of 12 items is running low.')
    expect(inventorySentence({ total: 1, low: 1 })).toBe('1 of 1 item is running low.')
    expect(inventorySentence({ total: 12, low: 0 })).toBe('Nothing is running low.')
    expect(inventorySentence({ total: 0, low: 0 })).toBe('No items yet.')
  })

  it('does not trust a low count larger than the total', () => {
    expect(inventorySentence({ total: 2, low: 9 })).toBe('2 of 2 items are running low.')
  })
})

describe('the inventory list', () => {
  const html = render()

  it('has one h1, one main landmark and the sentence', () => {
    expect(html.match(/<h1/g)).toHaveLength(1)
    expect(html).toMatch(/<h1[^>]*>Inventory<\/h1>/)
    expect(html.match(/<main id="main-content"/g)).toHaveLength(1)
    expect(html).toContain('2 of 4 items are running low.')
  })

  it('is a real table with the sketch columns', () => {
    const heads = [...html.matchAll(/<th scope="col"[^>]*>([^<]+)<\/th>/g)].map((m) => m[1])
    expect(heads).toEqual(['Item', 'Left', 'Minimum', 'Where', 'Updated'])
  })

  it('offers All and Running low with their counts, and marks the one in force', () => {
    expect(html).toMatch(
      /<a[^>]*aria-current="true"[^>]*href="\/dashboard\/inventory"[^>]*>All <span[^>]*>4<\/span><\/a>/,
    )
    const low = html.match(/<a[^>]*href="\/dashboard\/inventory\?low=1"[^>]*>.*?<\/a>/)?.[0] ?? ''
    expect(text(low)).toContain('Running low 2')
    expect(low).not.toContain('aria-current')
    expect(render({ lowOnly: true })).toMatch(
      /<a[^>]*aria-current="true"[^>]*href="\/dashboard\/inventory\?low=1"/,
    )
  })

  it('counts in each filter the rows it will show for the search in force', () => {
    // A search for "key" finds one healthy item. "Running low 2" beside it
    // would lead to an empty table, so the filters count inside the search
    // while the sentence above keeps describing the whole inventory.
    const searching = render({
      q: 'key',
      items: ITEMS.filter((i) => i.name === 'Keyboards'),
      found: { all: 1, low: 0 },
    })
    const nav = /<nav aria-label="Filter items"[\s\S]*?<\/nav>/.exec(searching)?.[0] ?? ''
    const links = [...nav.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/g)]
    expect(links.map((m) => text(m[2]).trim())).toEqual(['All 1', 'Running low 0'])
    expect(links[1][1]).toContain('href="/dashboard/inventory?low=1&amp;q=key"')
    expect(searching).toContain('2 of 4 items are running low.')
    expect(text(searching)).toContain('Showing 1 of 4.')
  })

  it('keeps the search when the filter changes, and the filter when searching', () => {
    expect(inventoryHref({ low: true, q: 'toner' })).toBe('/dashboard/inventory?low=1&q=toner')
    expect(inventoryHref({ low: false, q: '' })).toBe('/dashboard/inventory')
    const searching = render({ q: 'toner', lowOnly: true })
    expect(searching).toContain('href="/dashboard/inventory?q=toner"')
    expect(searching).toContain('<input type="hidden" name="low" value="1"/>')
    expect(html).not.toContain('type="hidden"')
  })

  it('says Low in words, with the amber ring, only on rows at or under their minimum', () => {
    for (const name of ['Black toner', 'Label rolls']) {
      const row = rowOf(html, name)
      expect(text(row), name).toMatch(/\bLow\b/)
      // The ring of the status vocabulary and its color, next to the word.
      expect(row, name).toMatch(/aria-hidden[^>]*rounded-full border-\[1\.5px\] border-current/)
      expect(row, name).toContain('text-status-pending')
    }
    for (const name of ['Keyboards', 'Headsets']) {
      const row = rowOf(html, name)
      expect(row, name).not.toBe('')
      expect(text(row), name).not.toMatch(/\bLow\b|In stock/)
      expect(row, name).not.toContain('text-status-')
    }
    // Low items lead, as the footnote says.
    expect(html.indexOf('Black toner')).toBeLessThan(html.indexOf('Headsets'))
    expect(html).toContain('Items that are running low come first.')
  })

  it('links each name to its edit page and keeps the item and serial numbers in view', () => {
    expect(html).toMatch(/<a[^>]*href="\/dashboard\/inventory\/b\/edit"[^>]*>Black toner<\/a>/)
    const toner = text(rowOf(html, 'Black toner'))
    expect(toner).toContain('Item number PRN-004')
    expect(toner).toContain('Serial CN12345678')
    expect(text(rowOf(html, 'Label rolls'))).toContain('Serial LR-77')
    expect(text(rowOf(html, 'Keyboards'))).toContain('KB-001')
    // Nothing is invented for an item that has neither.
    expect(rowOf(html, 'Headsets')).not.toContain('font-mono')
  })

  it('shows where an item is and the day it last changed, in the office timezone', () => {
    const toner = text(rowOf(html, 'Black toner'))
    expect(toner).toContain('Supply closet')
    expect(toner).toContain('Dec 23')
    expect(text(rowOf(html, 'Headsets'))).toContain('Not set')
    expect(html).toContain('<time dateTime="2026-12-23T18:00:00Z">')
  })

  it('keeps the place on a narrow screen, in a quiet line under the name', () => {
    // Below the wide table the Where column is gone, and where a spare is
    // kept is the thing a person looking for it on a phone needs.
    const toner = rowOf(html, 'Black toner')
    const cells = [...toner.matchAll(/<td\b[\s\S]*?<\/td>/g)].map((m) => m[0])
    const line = /<p class="([^"]*)">Where: Supply closet<\/p>/.exec(cells[0])
    expect(line).not.toBeNull()
    const classes = (line?.[1] ?? '').split(' ')
    expect(classes).toContain('lg:hidden')
    // A long place with no spaces breaks instead of widening the table.
    expect(classes).toContain('[overflow-wrap:anywhere]')
    // The column itself still gives way below the wide table.
    expect(cells[3]).toMatch(/<td class="[^"]*\bmax-lg:hidden\b[^"]*">Supply closet<\/td>/)
    // An item with no place gets no line, and nothing is invented for it.
    expect(rowOf(html, 'Headsets')).not.toContain('Where:')
  })

  it('draws nothing the page has no data or action for', () => {
    // One action, one filter, one search. No paging, no second button.
    expect(html.match(/pill-primary/g)).toHaveLength(1)
    expect(html).toMatch(/<a[^>]*href="\/dashboard\/inventory\/new"[^>]*>Add an item<\/a>/)
    expect(html.match(/<nav/g)).toHaveLength(1)
    expect(html.match(/<form/g)).toHaveLength(1)
    expect(html).not.toMatch(/Show all|Showing \d/)
    expect(html).not.toMatch(/<h2|<select|type="checkbox"/)
  })
})

describe('inventoryView', () => {
  // What the page hands the screen: the rows the search matched, cut down to
  // the filter in force, and the count each filter would show.
  const matched = sortInventory([
    item({ id: 't1', name: 'Black toner', quantity: 1 }),
    item({ id: 't2', name: 'Cyan toner', quantity: 9 }),
    item({ id: 't3', name: 'Toner waste box', quantity: 6 }),
  ])

  it('counts every match under All and the low ones under Running low', () => {
    const view = inventoryView(matched, false)
    expect(view.found).toEqual({ all: 3, low: 1 })
    expect(view.items.map((i) => i.id)).toEqual(['t1', 't2', 't3'])
  })

  it('shows on Running low exactly as many rows as that filter counted', () => {
    const view = inventoryView(matched, true)
    expect(view.items.map((i) => i.id)).toEqual(['t1'])
    expect(view.found).toEqual({ all: 3, low: 1 })
    expect(view.items).toHaveLength(view.found.low)
    expect(inventoryView(matched, false).items).toHaveLength(view.found.all)
  })

  it('counts nothing as low when the search matched only healthy items', () => {
    const healthy = matched.slice(1)
    expect(inventoryView(healthy, true)).toEqual({ items: [], found: { all: 2, low: 0 } })
    expect(inventoryView([], false)).toEqual({ items: [], found: { all: 0, low: 0 } })
  })
})

describe('the inventory search box', () => {
  const html = render()
  const form = html.match(/<form.*?<\/form>/)?.[0] ?? ''

  it('is a plain search of the same page, named for assistive technology', () => {
    expect(form).toMatch(/<form[^>]*role="search"[^>]*action="\/dashboard\/inventory"/)
    expect(form).toContain('<label for="inventory-q" class="sr-only">Search by name or item number</label>')
    const field = form.match(/<input[^>]*id="inventory-q"[^>]*>/)?.[0] ?? ''
    expect(field).toContain('name="q"')
    // Not type="search": a browser keeps room inside one for its own clear
    // button, and that room is what cut the placeholder short. The phone
    // keyboard still offers a search key.
    expect(field).toContain('type="text"')
    expect(field).toContain('enterKeyHint="search"')
    expect(form).toMatch(/<button type="submit"[^>]*>Search<\/button>/)
  })

  it('can never be narrower than its placeholder', () => {
    // The live site cut the placeholder off: the field was a fixed 240px. Now
    // a hidden copy of the placeholder shares the field's cell and holds it
    // open, and the cell may not shrink below its content.
    expect(form).not.toMatch(/w-\[240px\]/)
    const cell = form.match(/<span class="grid [^"]*">.*?<\/span>\s*<input[^>]*>/)?.[0] ?? ''
    expect(cell).toMatch(/^<span class="grid [^"]*\bmin-w-min\b/)
    const copy = cell.match(/<span aria-hidden="true" class="([^"]*)">([^<]*)<\/span>/)
    const field = cell.match(/<input[^>]*class="([^"]*)"[^>]*>/)
    expect(copy?.[2]).toBe('Name or item number')
    expect(field?.[0]).toContain('placeholder="Name or item number"')
    expect(copy?.[1]).toContain('whitespace-nowrap')
    // The copy and the field agree on everything that decides a width.
    for (const cls of ['text-[16px]', 'lg:text-[14px]', 'px-4', 'border']) {
      expect(copy?.[1].split(' '), cls).toContain(cls)
      expect(field?.[1].split(' '), cls).toContain(cls)
    }
    // The browser's own default width must not be what holds it open.
    expect(field?.[0]).toContain('size="1"')
    // The button drops under the field before any word is cut.
    expect(form).toMatch(/<form[^>]*class="[^"]*\bflex-wrap\b/)
  })
})

describe('the inventory list with nothing to show', () => {
  it('says what the screen is for and offers the one action, when there are no items', () => {
    const html = render({ items: [], total: 0, low: 0 })
    expect(html.match(/<h1/g)).toHaveLength(1)
    expect(html).toContain('No items yet.')
    expect(html).toContain('Keep track of the things your team looks after here')
    expect(html.match(/href="\/dashboard\/inventory\/new"/g)).toHaveLength(1)
    expect(html).toContain('Add the first item')
    // Nothing to filter or search yet, so neither is drawn.
    expect(html).not.toMatch(/<table|<nav|<form/)
  })

  it('says nothing matches and offers the way back, when a search finds nothing', () => {
    const html = render({ items: [], q: 'zebra' })
    expect(html).toContain('No item matches “zebra”.')
    expect(text(html)).toContain('Showing 0 of 4.')
    expect(html).toMatch(/<a[^>]*href="\/dashboard\/inventory"[^>]*>Show all 4<\/a>/)
    // The columns stay, so the screen does not change shape.
    expect(html).toContain('<table')
  })

  it('says nothing is running low on that filter', () => {
    expect(render({ items: [], low: 0, lowOnly: true })).toMatch(
      /<td colSpan="5"[^>]*>Nothing is running low\.<\/td>/i,
    )
  })

  it('says how many are showing while a filter is on', () => {
    const html = render({ items: ITEMS.slice(0, 2), lowOnly: true })
    expect(text(html)).toContain('Showing 2 of 4. Show all 4')
  })
})

describe('changedDay', () => {
  it('names the day in the organization timezone, not in UTC', () => {
    // 03:00 UTC on the 24th is still the evening of the 23rd in New York.
    expect(changedDay('2026-12-24T03:00:00Z', NOW, 'America/New_York')).toBe('Dec 23')
    expect(changedDay('2026-12-24T03:00:00Z', NOW, 'UTC')).toBe('Dec 24')
  })

  it('adds the year once it is not this year, and survives a broken date', () => {
    expect(changedDay('2025-11-30T15:00:00Z', NOW, 'UTC')).toBe('Nov 30, 2025')
    expect(changedDay('not a date', NOW, 'UTC')).toBe('')
  })
})

describe('the stock chip on the edit screen', () => {
  it('pairs a word with a shape of its own for each state', () => {
    const low = renderToStaticMarkup(<StockChip item={{ quantity: 2, min_stock: 2 }} />)
    const fine = renderToStaticMarkup(<StockChip item={{ quantity: 3, min_stock: 2 }} />)
    expect(low).toContain('Low stock')
    expect(low).toContain('border-current')
    expect(fine).toContain('In stock')
    expect(fine).not.toContain('border-current')
  })
})

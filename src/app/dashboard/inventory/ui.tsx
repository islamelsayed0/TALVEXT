import Link from 'next/link'

import { StatusText } from '@/components/status-mark'
import type { InventoryItem } from '@/lib/db/types'
import { isLowStock } from '@/lib/db/inventory'

import {
  FOOTNOTE,
  MORE,
  PILL,
  ROW_NAME,
  ScreenHead,
  ScreenPage,
  SegTabs,
  TablePanel,
  TD,
  TD_EMPTY,
  TD_NUM,
  TH,
  TH_NUM,
} from '../_shell/table'
import { SearchForm } from '../articles/ui'
import { ghostButton, primaryButton } from '../monitors/ui'
import { FormError, ticketFieldClass } from '../tickets/ui'

/**
 * The inventory screens. The list is built on the plain screen kit: a page
 * head with one sentence, a filter with its counts, and a real table. The
 * add and edit form below it is still in the older look.
 *
 * All server rendered. Every form posts to a server action or is a plain
 * GET, and validation failures round trip through query params (the monitors
 * form idiom).
 *
 * Running low is a warning, not an outage, so it wears the amber ring of the
 * status vocabulary and always the word with it. An item that is fine
 * carries no mark at all in the list: the absence is the good news, and a
 * column of green would bury the few that need buying.
 */

const INVENTORY = '/dashboard/inventory'
const NEW = '/dashboard/inventory/new'

/** The chip beside the heading of the edit screen. */
export function StockChip({
  item,
}: {
  item: Pick<InventoryItem, 'quantity' | 'min_stock'>
}) {
  const low = isLowStock(item)
  return (
    <StatusText tone={low ? 'pending' : 'up'} label={low ? 'Low stock' : 'In stock'} />
  )
}

// ---------------------------------------------------------------------------
// The list.

/** The sentence under the page name. Counts are of every item, so it does
 * not change while a filter or a search is on. */
export function inventorySentence(input: { total: number; low: number }): string {
  const total = Math.max(0, input.total)
  const low = Math.min(Math.max(0, input.low), total)
  if (total === 0) return 'No items yet.'
  if (low === 0) return 'Nothing is running low.'
  return `${low} of ${total} ${total === 1 ? 'item' : 'items'} ${
    low === 1 ? 'is' : 'are'
  } running low.`
}

/**
 * What the list shows for a search: the rows of the filter in force, and how
 * many rows each filter would show.
 *
 * The filters keep the search when one is chosen, so their counts are taken
 * inside it. Counted over the whole inventory, "Running low 8" beside a
 * search that matched two healthy items would lead to an empty table.
 *
 * `matched` is every item the search found, whatever its stock, in the order
 * the data layer gives (low first, then by name). With no search that is the
 * whole inventory, and the counts are the ones the sentence gives.
 */
export function inventoryView<T extends Pick<InventoryItem, 'quantity' | 'min_stock'>>(
  matched: readonly T[],
  lowOnly: boolean,
): { items: T[]; found: { all: number; low: number } } {
  const low = matched.filter(isLowStock)
  return {
    items: lowOnly ? low : [...matched],
    found: { all: matched.length, low: low.length },
  }
}

/** The list's address for a choice of filter, keeping the search. */
export function inventoryHref(input: { low: boolean; q: string }): string {
  const params = new URLSearchParams()
  if (input.low) params.set('low', '1')
  if (input.q) params.set('q', input.q)
  const s = params.toString()
  return s ? `${INVENTORY}?${s}` : INVENTORY
}

/** The day an item last changed, in the organization's own timezone: "Dec
 * 23", with the year once it is not this year. Empty for an unreadable date. */
export function changedDay(iso: string, nowMs: number, timeZone: string): string {
  const then = Date.parse(iso)
  if (!Number.isFinite(then)) return ''
  const year = (ms: number) =>
    new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric' }).format(new Date(ms))
  return new Intl.DateTimeFormat('en-US', {
    timeZone,
    month: 'short',
    day: 'numeric',
    ...(year(then) === year(nowMs) ? {} : { year: 'numeric' }),
  }).format(new Date(then))
}

/** What the table says with no rows to show. */
function emptyText(q: string, lowOnly: boolean): string {
  if (q && lowOnly) return `Nothing running low matches “${q}”.`
  if (q) return `No item matches “${q}”.`
  return 'Nothing is running low.'
}

export function InventoryScreen({
  items,
  total,
  low,
  found,
  q,
  lowOnly,
  nowMs,
  timeZone,
}: {
  /** The rows to show, already narrowed, low items first. */
  items: readonly InventoryItem[]
  /** How many items exist with nothing narrowing the list. */
  total: number
  /** How many of those are at or under their minimum. */
  low: number
  /** How many rows each filter shows for the search in force: the counts in
   * the filter row. The sentence above keeps to the whole inventory. */
  found: { all: number; low: number }
  q: string
  lowOnly: boolean
  nowMs: number
  /** The organization's timezone, for the day an item last changed. */
  timeZone: string
}) {
  const narrowed = q !== '' || lowOnly
  return (
    <ScreenPage>
      <ScreenHead title="Inventory" sentence={inventorySentence({ total, low })}>
        {total === 0 ? null : (
          <Link href={NEW} className={PILL}>
            Add an item
          </Link>
        )}
      </ScreenHead>

      {total === 0 ? (
        <TablePanel className="mt-5">
          <div className="flex flex-col items-start gap-4 px-[18px] py-6 max-[359px]:px-3">
            <p className="max-w-[38rem] text-[14px] text-pretty text-secondary-foreground">
              Keep track of the things your team looks after here: computers,
              printers, spare parts, cables, toner. Each item has a count and a
              minimum, and Talvext tells you when one is running low.
            </p>
            <Link href={NEW} className={PILL}>
              Add the first item
            </Link>
          </div>
        </TablePanel>
      ) : (
        <>
          <div className="mt-5 flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
            <SegTabs
              label="Filter items"
              className=""
              tabs={[
                {
                  key: 'all',
                  label: 'All',
                  count: found.all,
                  href: inventoryHref({ low: false, q }),
                  current: !lowOnly,
                },
                {
                  key: 'low',
                  label: 'Running low',
                  count: found.low,
                  href: inventoryHref({ low: true, q }),
                  current: lowOnly,
                },
              ]}
            />
            <SearchForm
              action={INVENTORY}
              id="inventory-q"
              label="Search by name or item number"
              placeholder="Name or item number"
              q={q}
              keep={lowOnly ? [{ name: 'low', value: '1' }] : undefined}
              className="max-sm:w-full"
            />
          </div>

          <TablePanel>
            <table aria-label="Items" className="w-full border-collapse text-[14px]">
              <thead>
                <tr>
                  <th scope="col" className={TH}>
                    Item
                  </th>
                  <th scope="col" className={TH_NUM}>
                    Left
                  </th>
                  <th scope="col" className={TH_NUM}>
                    Minimum
                  </th>
                  <th scope="col" className={`${TH} max-lg:hidden`}>
                    Where
                  </th>
                  <th scope="col" className={`${TH} max-lg:hidden`}>
                    Updated
                  </th>
                </tr>
              </thead>
              <tbody className="[&>tr:last-child>*]:border-b-0">
                {items.length === 0 ? (
                  <tr>
                    <td colSpan={5} className={`${TD_EMPTY} py-6`}>
                      {emptyText(q, lowOnly)}
                    </td>
                  </tr>
                ) : (
                  items.map((item) => (
                    <tr
                      key={item.id}
                      className="transition-colors duration-150 hover:bg-(--tile-bg)"
                    >
                      {/* On a narrow screen the cell is padded to 44px and the
                          name fills it, so a thumb has the whole height. TD
                          carries the same padding for a wide touch screen. */}
                      <td className={`${TD} max-lg:py-3`}>
                        <span className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5">
                          <Link
                            href={`${INVENTORY}/${item.id}/edit`}
                            className={`${ROW_NAME} max-lg:leading-5 pointer-coarse:leading-5`}
                          >
                            {item.name}
                          </Link>
                          {isLowStock(item) ? (
                            <StatusText
                              tone="pending"
                              label="Low"
                              size={10}
                              className="text-[13px] font-semibold"
                            />
                          ) : null}
                        </span>
                        {item.item_number || item.serial_number ? (
                          <p className="mt-px font-mono text-[12.5px] break-words text-muted-foreground">
                            {item.item_number ? (
                              <span>
                                <span className="sr-only">Item number </span>
                                {item.item_number}
                              </span>
                            ) : null}
                            {item.item_number && item.serial_number ? ' · ' : null}
                            {item.serial_number ? (
                              <span>Serial {item.serial_number}</span>
                            ) : null}
                          </p>
                        ) : null}
                        {/* The narrow table has no Where column, so the
                            place rides here. Hidden where the column shows
                            it. An item with no place gets no line. */}
                        {item.location ? (
                          <p className="mt-px text-[13px] [overflow-wrap:anywhere] text-muted-foreground lg:hidden">
                            Where: {item.location}
                          </p>
                        ) : null}
                      </td>
                      <td className={`${TD_NUM} text-secondary-foreground`}>
                        {item.quantity}
                      </td>
                      <td className={`${TD_NUM} text-secondary-foreground`}>
                        {item.min_stock}
                      </td>
                      <td className={`${TD} text-secondary-foreground max-lg:hidden`}>
                        {item.location ?? (
                          <span className="text-muted-foreground">Not set</span>
                        )}
                      </td>
                      <td
                        className={`${TD} whitespace-nowrap text-secondary-foreground max-lg:hidden`}
                      >
                        <time dateTime={item.updated_at}>
                          {changedDay(item.updated_at, nowMs, timeZone)}
                        </time>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </TablePanel>

          <p className={FOOTNOTE}>
            {narrowed ? (
              <>
                Showing {items.length} of {total}.{' '}
                <Link href={INVENTORY} className={MORE}>
                  Show all {total}
                </Link>
              </>
            ) : (
              'Items that are running low come first.'
            )}
          </p>
        </>
      )}
    </ScreenPage>
  )
}

// ---------------------------------------------------------------------------
// The add and edit form.

export type InventoryFormDefaults = {
  name: string
  itemNumber: string
  serialNumber: string
  location: string
  quantity: string
  minStock: string
  buyUrl: string
  notes: string
}

export function inventoryFormDefaults(item: InventoryItem): InventoryFormDefaults {
  return {
    name: item.name,
    itemNumber: item.item_number ?? '',
    serialNumber: item.serial_number ?? '',
    location: item.location ?? '',
    quantity: String(item.quantity),
    minStock: String(item.min_stock),
    buyUrl: item.buy_url ?? '',
    notes: item.notes ?? '',
  }
}

/**
 * The add and edit form. `error` and the defaults come from query params on
 * a failed submit, so the entered values survive the round trip.
 */
export function InventoryForm({
  action,
  submitLabel,
  cancelHref,
  defaults,
  error,
  itemId,
}: {
  action: (formData: FormData) => Promise<void>
  submitLabel: string
  cancelHref: string
  defaults: InventoryFormDefaults
  error?: string
  itemId?: string
}) {
  return (
    <form
      action={action}
      className="flex w-full max-w-[640px] flex-col gap-4 rounded-button border border-border bg-card p-6"
    >
      {itemId ? <input type="hidden" name="id" value={itemId} /> : null}
      <FormError message={error} />

      <label className="flex flex-col gap-1.5">
        <span className="text-[12.5px] text-muted-foreground">Name</span>
        <input
          name="name"
          defaultValue={defaults.name}
          required
          maxLength={120}
          className={ticketFieldClass}
          placeholder="Toner cartridge, HP 26A"
        />
      </label>

      <div className="flex flex-col gap-4 sm:flex-row">
        <label className="flex flex-1 flex-col gap-1.5">
          <span className="text-[12.5px] text-muted-foreground">Item number</span>
          <input
            name="item_number"
            defaultValue={defaults.itemNumber}
            maxLength={60}
            className={ticketFieldClass}
            placeholder="PRN-004"
          />
          <span className="text-[11.5px] text-quiet">
            Your own label. Unique in your organization; leave empty if unnumbered.
          </span>
        </label>

        <label className="flex flex-1 flex-col gap-1.5">
          <span className="text-[12.5px] text-muted-foreground">Serial number</span>
          <input
            name="serial_number"
            defaultValue={defaults.serialNumber}
            maxLength={120}
            className={ticketFieldClass}
            placeholder="CN12345678"
          />
          <span className="text-[11.5px] text-quiet">
            The vendor serial, if it has one.
          </span>
        </label>
      </div>

      <div className="flex flex-col gap-4 sm:flex-row">
        <label className="flex flex-1 flex-col gap-1.5">
          <span className="text-[12.5px] text-muted-foreground">Location</span>
          <input
            name="location"
            defaultValue={defaults.location}
            maxLength={120}
            className={ticketFieldClass}
            placeholder="Storage room B, shelf 2"
          />
        </label>

        <label className="flex w-full flex-col gap-1.5 sm:w-[120px]">
          <span className="text-[12.5px] text-muted-foreground">Quantity</span>
          <input
            name="quantity"
            type="number"
            min={0}
            step={1}
            required
            defaultValue={defaults.quantity}
            className={ticketFieldClass}
          />
        </label>

        <label className="flex w-full flex-col gap-1.5 sm:w-[120px]">
          <span className="text-[12.5px] text-muted-foreground">Minimum stock</span>
          <input
            name="min_stock"
            type="number"
            min={0}
            step={1}
            required
            defaultValue={defaults.minStock}
            className={ticketFieldClass}
          />
        </label>
      </div>

      <label className="flex flex-col gap-1.5">
        <span className="text-[12.5px] text-muted-foreground">Buy link</span>
        <input
          name="buy_url"
          type="url"
          defaultValue={defaults.buyUrl}
          className={ticketFieldClass}
          placeholder="https://store.example.com/toner-26a"
        />
        <span className="text-[11.5px] text-quiet">
          Where to reorder. http or https, optional.
        </span>
      </label>

      <label className="flex flex-col gap-1.5">
        <span className="text-[12.5px] text-muted-foreground">Notes</span>
        <textarea
          name="notes"
          defaultValue={defaults.notes}
          rows={4}
          maxLength={2000}
          className={`${ticketFieldClass} h-auto min-h-[96px] resize-y py-3 leading-relaxed`}
          placeholder="Fits the two Laserjets on the third floor."
        />
      </label>

      <div className="flex items-center gap-3">
        <button type="submit" className={primaryButton}>
          {submitLabel}
        </button>
        <a href={cancelHref} className={ghostButton}>
          Cancel
        </a>
      </div>
    </form>
  )
}

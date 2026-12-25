import Link from 'next/link'

import type { InventoryItem } from '@/lib/db/types'

import {
  Doors,
  FIELD,
  GlassPage,
  Hero,
  LINE_EDGE,
  PANE,
  PANE_TITLE,
  PILL_GO,
  PILL_QUIET,
  QUIET_TITLE,
  ROW_LINK,
  choiceClass,
} from '../_shell/glass'
import { ComputersTabs } from '../computers-nav'
import { deleteInventoryItemAction } from './actions'
import {
  filterSentence,
  inventoryHeadline,
  inventoryHref,
  splitStock,
  stockSentence,
} from './lib'
import { InventoryForm, StockMark, type InventoryFormDefaults } from './ui'

/**
 * The inventory screens, in the glass look. The headline is the answer: is
 * anything running low. Under it, what to reorder first, then everything
 * else.
 *
 * The headline is built from every item the office tracks, never from the
 * filtered list, so a search cannot change what the page claims. A filter
 * says what it is doing in a sentence of its own.
 */

function ItemRow({ item }: { item: InventoryItem }) {
  return (
    <li className={LINE_EDGE}>
      {/* The row is a div, not the li: tests/e2e/inventory.spec.mjs finds an
          item's row as the div that holds its name. */}
      <div className="grid grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)_13.5rem] items-center gap-x-8 gap-y-2 max-md:grid-cols-1">
        <div className="flex min-w-0 flex-col gap-1">
          <strong className="text-[17px] font-medium text-foreground">
            <Link href={`/dashboard/inventory/${item.id}/edit`} className={ROW_LINK}>
              {item.name}
            </Link>
          </strong>
          {item.serial_number ? (
            <span className="font-mono text-[13.5px] wrap-anywhere text-muted-foreground">
              {item.serial_number}
            </span>
          ) : null}
        </div>

        <div className="flex min-w-0 flex-col gap-1 text-[14.5px] text-muted-foreground">
          {item.location ? <span>{item.location}</span> : null}
          {item.item_number ? (
            <span className="font-mono text-[13.5px] wrap-anywhere">{item.item_number}</span>
          ) : null}
        </div>

        <div className="flex flex-col gap-1 md:items-end md:text-right">
          <StockMark item={item} />
          <span className="text-[14px] text-muted-foreground tabular-nums">
            {stockSentence(item)}
          </span>
        </div>
      </div>
    </li>
  )
}

export function InventoryScreen({
  items,
  all,
  q,
  lowOnly,
}: {
  /** The rows to show, already narrowed by the filter, low stock first. */
  items: InventoryItem[]
  /** Every item the org tracks, for the headline. */
  all: InventoryItem[]
  q: string
  lowOnly: boolean
}) {
  const { low, stocked } = splitStock(items)
  const filtered = filterSentence({ q, lowOnly, shown: items.length, total: all.length })

  return (
    <GlassPage>
      <ComputersTabs />
      <Hero {...inventoryHeadline(all)} />

      <div className="flex flex-col gap-[18px]">
        {all.length === 0 ? (
          <section
            aria-labelledby="inventory-first"
            className={`${PANE} mx-auto flex max-w-xl flex-col items-start gap-3.5`}
          >
            <h2 id="inventory-first" className={PANE_TITLE}>
              Start with what runs out
            </h2>
            <p className="text-pretty text-secondary-foreground">
              Each item carries a quantity and a minimum stock. When the
              quantity reaches the minimum, Talvext says it is time to reorder.
            </p>
            <div className="pt-3">
              <Link href="/dashboard/inventory/new" className={PILL_GO}>
                Add the first item
              </Link>
            </div>
          </section>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
            <nav aria-label="Filter by stock" className="flex flex-wrap gap-2">
              <Link
                href={inventoryHref({ q, lowOnly: false })}
                aria-current={!lowOnly ? 'page' : undefined}
                className={choiceClass(!lowOnly)}
              >
                All
              </Link>
              <Link
                href={inventoryHref({ q, lowOnly: true })}
                aria-current={lowOnly ? 'page' : undefined}
                className={choiceClass(lowOnly)}
              >
                Low stock
              </Link>
            </nav>
            <div className="flex flex-wrap items-center gap-2.5 max-sm:w-full">
              <form
                action="/dashboard/inventory"
                role="search"
                className="flex items-center gap-2.5 max-sm:w-full"
              >
                {lowOnly ? <input type="hidden" name="low" value="1" /> : null}
                <label htmlFor="inventory-q" className="sr-only">
                  Search name or item number
                </label>
                {/* The width lives on a wrapper: the field's own class already
                    sets one, and two width utilities on one element race. */}
                <div className="w-[15rem] max-sm:w-auto max-sm:min-w-0 max-sm:flex-1">
                  <input
                    id="inventory-q"
                    type="search"
                    name="q"
                    defaultValue={q}
                    placeholder="Name or item number"
                    className={FIELD}
                  />
                </div>
                <button type="submit" className={PILL_QUIET}>
                  Search
                </button>
              </form>
              <Link href="/dashboard/inventory/new" className={PILL_QUIET}>
                Add an item
              </Link>
            </div>
          </div>
        )}

        {filtered ? (
          <p className="text-center text-[14.5px] text-muted-foreground">
            {filtered}{' '}
            <Link href="/dashboard/inventory" className={`${ROW_LINK} text-foreground`}>
              Show everything
            </Link>
          </p>
        ) : null}

        {low.length > 0 ? (
          <section aria-labelledby="inventory-low" className={PANE}>
            <h2 id="inventory-low" className={`${PANE_TITLE} mb-6`}>
              Time to reorder
            </h2>
            <ul>
              {low.map((item) => (
                <ItemRow key={item.id} item={item} />
              ))}
            </ul>
          </section>
        ) : null}

        {stocked.length > 0 ? (
          <section aria-labelledby="inventory-stocked" className={PANE}>
            <h2 id="inventory-stocked" className={`${QUIET_TITLE} mb-5`}>
              {low.length > 0 ? 'Everything else' : 'What you track'}
            </h2>
            <ul>
              {stocked.map((item) => (
                <ItemRow key={item.id} item={item} />
              ))}
            </ul>
          </section>
        ) : null}
      </div>
    </GlassPage>
  )
}

/** The add and edit screens: one pane, one form. */
export function InventoryFormScreen({
  title,
  subtitle,
  action,
  submitLabel,
  cancelHref,
  defaults,
  error,
  item,
}: {
  title: string
  subtitle: string
  action: (formData: FormData) => Promise<void>
  submitLabel: string
  cancelHref: string
  defaults: InventoryFormDefaults
  error?: string
  /** The stored item, when editing. */
  item?: InventoryItem
}) {
  return (
    <GlassPage width="max-w-[760px]">
      <ComputersTabs />
      <Hero title={title} accent={null} subtitle={subtitle} />
      <div className={PANE}>
        {item ? (
          /* What is stored now. A changed quantity shows on the list after
             saving, where the mark is worked out again. */
          <p className="mb-6 flex flex-wrap items-baseline gap-x-4 gap-y-1 border-b border-border pb-5">
            <StockMark item={item} />
            <span className="text-[14.5px] text-muted-foreground tabular-nums">
              {stockSentence(item)}
            </span>
          </p>
        ) : null}
        <InventoryForm
          action={action}
          submitLabel={submitLabel}
          cancelHref={cancelHref}
          defaults={defaults}
          error={error}
          itemId={item?.id}
        />
      </div>
      {item ? (
        <Doors
          label="More"
          doors={[
            { href: `/dashboard/inventory/${item.id}/delete`, label: 'Delete this item' },
          ]}
        />
      ) : null}
    </GlassPage>
  )
}

/**
 * The plain confirmation for deletion, the monitors idiom: its own page,
 * fully server side. The delete button uses the primary accent, not red; red
 * is reserved for status meaning, never chrome. The deletion itself is
 * audited by the database trigger.
 */
export function DeleteInventoryItemScreen({
  item,
}: {
  item: Pick<InventoryItem, 'id' | 'name'>
}) {
  return (
    <GlassPage width="max-w-[760px]">
      <ComputersTabs />
      <Hero
        title="Delete this item?"
        accent={null}
        subtitle={`${item.name} is removed from your inventory. There is no undo, and the deletion is recorded in the audit log.`}
      />
      <form
        action={deleteInventoryItemAction}
        className="flex flex-wrap justify-center gap-2.5"
      >
        <input type="hidden" name="id" value={item.id} />
        <button type="submit" className={PILL_GO}>
          Delete item
        </button>
        <Link href={`/dashboard/inventory/${item.id}/edit`} className={PILL_QUIET}>
          Keep it
        </Link>
      </form>
    </GlassPage>
  )
}

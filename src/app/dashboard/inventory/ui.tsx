import Link from 'next/link'

import { StatusText } from '@/components/status-mark'
import type { InventoryItem } from '@/lib/db/types'

import {
  ALERT,
  FIELD,
  FIELD_AREA,
  FormField,
  PILL_GO,
  PILL_QUIET,
  STATUS,
} from '../_shell/glass'
import { runningLow } from './lib'

/**
 * Shared server rendered pieces for the inventory screens. No client
 * components; every form posts to a server action, and validation failures
 * round trip through query params (the monitors form idiom).
 *
 * Color rule: the stock mark uses the reserved status tokens and only them,
 * each with its own shape and its words. Low stock is the alarm this feature
 * exists to surface, so it wears the red diamond; healthy stock wears the
 * green circle.
 */

export function StockMark({
  item,
}: {
  item: Pick<InventoryItem, 'quantity' | 'min_stock'>
}) {
  const low = runningLow(item)
  return (
    <StatusText
      tone={low ? 'down' : 'up'}
      size={11}
      label={low ? 'Low stock' : 'In stock'}
      className={STATUS}
    />
  )
}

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
    <form action={action} className="flex flex-col gap-6">
      {itemId ? <input type="hidden" name="id" value={itemId} /> : null}

      {error ? (
        <p role="alert" className={ALERT}>
          {error}
        </p>
      ) : null}

      <FormField id="item-name" label="Name">
        <input
          id="item-name"
          name="name"
          defaultValue={defaults.name}
          required
          maxLength={120}
          className={FIELD}
          placeholder="Toner cartridge, HP 26A"
        />
      </FormField>

      <div className="flex gap-5 max-sm:flex-col">
        <FormField
          id="item-number"
          label="Item number"
          hint="Your own label. No two items share one."
          className="flex-1"
        >
          <input
            id="item-number"
            name="item_number"
            defaultValue={defaults.itemNumber}
            maxLength={60}
            aria-describedby="item-number-hint"
            className={`${FIELD} font-mono`}
            placeholder="PRN-004"
          />
        </FormField>

        <FormField
          id="item-serial"
          label="Serial number"
          hint="The maker's serial, if it has one."
          className="flex-1"
        >
          <input
            id="item-serial"
            name="serial_number"
            defaultValue={defaults.serialNumber}
            maxLength={120}
            aria-describedby="item-serial-hint"
            className={`${FIELD} font-mono`}
            placeholder="CN12345678"
          />
        </FormField>
      </div>

      <FormField id="item-location" label="Location">
        <input
          id="item-location"
          name="location"
          defaultValue={defaults.location}
          maxLength={120}
          className={FIELD}
          placeholder="Storage room B, shelf 2"
        />
      </FormField>

      <div className="flex gap-5 max-sm:flex-col">
        <FormField id="item-quantity" label="Quantity" className="flex-1">
          <input
            id="item-quantity"
            name="quantity"
            type="number"
            min={0}
            step={1}
            required
            defaultValue={defaults.quantity}
            className={`${FIELD} tabular-nums`}
          />
        </FormField>

        <FormField
          id="item-min"
          label="Minimum stock"
          hint="At or under this, the item counts as running low."
          className="flex-1"
        >
          <input
            id="item-min"
            name="min_stock"
            type="number"
            min={0}
            step={1}
            required
            defaultValue={defaults.minStock}
            aria-describedby="item-min-hint"
            className={`${FIELD} tabular-nums`}
          />
        </FormField>
      </div>

      <FormField
        id="item-buy"
        label="Buy link"
        hint="Where to reorder. It starts with http or https. Optional."
      >
        <input
          id="item-buy"
          name="buy_url"
          type="url"
          defaultValue={defaults.buyUrl}
          aria-describedby="item-buy-hint"
          className={`${FIELD} font-mono`}
          placeholder="https://store.example.com/toner"
        />
      </FormField>

      <FormField id="item-notes" label="Notes">
        <textarea
          id="item-notes"
          name="notes"
          defaultValue={defaults.notes}
          rows={4}
          maxLength={2000}
          className={`${FIELD_AREA} resize-y`}
          placeholder="Fits the two Laserjets on the third floor."
        />
      </FormField>

      <div className="flex flex-wrap gap-2.5 pt-1">
        <button type="submit" className={PILL_GO}>
          {submitLabel}
        </button>
        <Link href={cancelHref} className={PILL_QUIET}>
          Cancel
        </Link>
      </div>
    </form>
  )
}

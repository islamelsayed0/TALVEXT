/**
 * How a day, an amount and a subscription are written, for the cloud costs
 * screen and for the alert emails. One place, so an email can never name a
 * day or an amount differently from the page it links to. Pure, and free of
 * server only imports: the connect form (a client component) reaches this
 * through the screen's own lib.
 */

import { CLOUD_NAME, type Cloud } from '@/lib/cloud/words'

import type { CostAnomaly } from './alerts'

export const SHORT_MONTHS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
]

/** "Dec 14" from '2026-12-14'. A day bucket has no timezone to convert. */
export function dayLabel(day: string): string {
  const [, m, d] = day.split('-').map(Number)
  return `${SHORT_MONTHS[m - 1]} ${d}`
}

/** What a subscription is called on screen and in a link. The whole id is
 * shown once, in the connection pane; everywhere else its last four do. */
export function subscriptionLabel(subscriptionId: string): string {
  return `Subscription ending ${subscriptionId.slice(-4)}`
}

/**
 * Money in the subscription's own currency. `whole` drops the cents, for the
 * headline once the amount is big enough that cents are noise. An unknown
 * currency code is shown as it came, after the number, instead of throwing.
 */
export function formatMoney(
  amount: number,
  currency: string,
  opts: { whole?: boolean } = {},
): string {
  const digits = opts.whole ? 0 : 2
  try {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency,
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
    }).format(amount)
  } catch {
    return `${amount.toFixed(digits)} ${currency}`
  }
}

/**
 * An unusual day, in words: what it cost against a typical day, and the one
 * service behind the rise when there is one. The page's notice and the alert
 * email both say exactly this. `cloud` names whose day it was, Azure when
 * left out.
 */
export function describeAnomaly(
  anomaly: CostAnomaly,
  cloud: Cloud = 'azure',
): { lead: string; why: string | null } {
  const day = dayLabel(anomaly.day)
  const cost = formatMoney(anomaly.cost, anomaly.currency)
  const typical = formatMoney(anomaly.typical, anomaly.currency)
  return {
    lead: `${CLOUD_NAME[cloud]} cost ${cost} on ${day}. A typical day in the two weeks before was ${typical}.`,
    why: anomaly.driver ? `Most of the rise came from ${anomaly.driver}.` : null,
  }
}

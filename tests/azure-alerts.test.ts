import { describe, expect, it } from 'vitest'

import {
  budgetMonthKey,
  credentialBand,
  credentialDaysLeft,
  decideBudgetAlert,
  decideCredentialAlert,
  findCostAnomaly,
  type CostDay,
} from '@/lib/azure/alerts'

const DAY = 24 * 60 * 60 * 1000
const NOW = Date.parse('2026-12-17T11:00:00Z')
const inDays = (n: number) => new Date(NOW + n * DAY).toISOString()

describe('credential expiry', () => {
  it('counts whole days left, rounding up, and goes to zero or below once past', () => {
    expect(credentialDaysLeft(inDays(14), NOW)).toBe(14)
    expect(credentialDaysLeft(inDays(0.2), NOW)).toBe(1)
    expect(credentialDaysLeft(inDays(-1), NOW)).toBeLessThanOrEqual(0)
  })

  it('puts an expiry in the band the certificate warnings use', () => {
    expect(credentialBand(null, NOW)).toBeNull()
    expect(credentialBand('not a date', NOW)).toBeNull()
    expect(credentialBand(inDays(30), NOW)).toBeNull()
    expect(credentialBand(inDays(14), NOW)).toBe('14d')
    expect(credentialBand(inDays(4), NOW)).toBe('14d')
    expect(credentialBand(inDays(3), NOW)).toBe('3d')
    expect(credentialBand(inDays(0.1), NOW)).toBe('3d')
    expect(credentialBand(inDays(-0.1), NOW)).toBe('expired')
  })

  it('warns once per band, and again only when the band gets worse', () => {
    const at14 = decideCredentialAlert({ expiresAt: inDays(10), alertedThreshold: null, nowMs: NOW })
    expect(at14).toEqual({ notify: '14d', newAlertedThreshold: '14d' })

    const again = decideCredentialAlert({ expiresAt: inDays(9), alertedThreshold: '14d', nowMs: NOW })
    expect(again).toEqual({ notify: null, newAlertedThreshold: '14d' })

    const at3 = decideCredentialAlert({ expiresAt: inDays(2), alertedThreshold: '14d', nowMs: NOW })
    expect(at3).toEqual({ notify: '3d', newAlertedThreshold: '3d' })

    const gone = decideCredentialAlert({ expiresAt: inDays(-1), alertedThreshold: '3d', nowMs: NOW })
    expect(gone).toEqual({ notify: 'expired', newAlertedThreshold: 'expired' })

    const stillGone = decideCredentialAlert({ expiresAt: inDays(-5), alertedThreshold: 'expired', nowMs: NOW })
    expect(stillGone.notify).toBeNull()
  })

  it('a password first seen two days out sends the three day warning only', () => {
    expect(
      decideCredentialAlert({ expiresAt: inDays(2), alertedThreshold: null, nowMs: NOW }),
    ).toEqual({ notify: '3d', newAlertedThreshold: '3d' })
  })

  it('clears the ledger once the expiry is far off again, so next year warns afresh', () => {
    expect(
      decideCredentialAlert({ expiresAt: inDays(365), alertedThreshold: 'expired', nowMs: NOW }),
    ).toEqual({ notify: null, newAlertedThreshold: null })
  })

  it('says nothing when no expiry was recorded', () => {
    expect(
      decideCredentialAlert({ expiresAt: null, alertedThreshold: null, nowMs: NOW }),
    ).toEqual({ notify: null, newAlertedThreshold: null })
  })
})

describe('budget', () => {
  const KEY = '2026-12-01'

  it('names a month by its first day', () => {
    expect(budgetMonthKey('2026-12-17')).toBe(KEY)
    expect(budgetMonthKey('2027-01-01')).toBe('2027-01-01')
  })

  it('alerts once when the month reaches the budget', () => {
    expect(
      decideBudgetAlert({ monthToDate: 600, budget: 600, alertedForMonth: null, monthKey: KEY }),
    ).toEqual({ notify: true, newAlertedForMonth: KEY })
    expect(
      decideBudgetAlert({ monthToDate: 700, budget: 600, alertedForMonth: KEY, monthKey: KEY }),
    ).toEqual({ notify: false, newAlertedForMonth: KEY })
  })

  it('stays quiet under the budget, with no budget, and with no number yet', () => {
    for (const input of [
      { monthToDate: 599.99, budget: 600 },
      { monthToDate: 5000, budget: null },
      { monthToDate: null, budget: 600 },
    ]) {
      expect(
        decideBudgetAlert({ ...input, alertedForMonth: null, monthKey: KEY }),
      ).toEqual({ notify: false, newAlertedForMonth: null })
    }
  })

  it('alerts again in a new month, because the ledger names the old one', () => {
    expect(
      decideBudgetAlert({
        monthToDate: 610,
        budget: 600,
        alertedForMonth: '2026-11-01',
        monthKey: KEY,
      }),
    ).toEqual({ notify: true, newAlertedForMonth: KEY })
  })

  it('leaves an old ledger alone while the new month is still under', () => {
    expect(
      decideBudgetAlert({
        monthToDate: 12,
        budget: 600,
        alertedForMonth: '2026-11-01',
        monthKey: KEY,
      }),
    ).toEqual({ notify: false, newAlertedForMonth: '2026-11-01' })
  })
})

describe('findCostAnomaly', () => {
  const TODAY = '2026-12-17'
  /** `count` days ending the day before `end`, each costing what `cost` says. */
  function days(end: string, count: number, cost: (i: number) => number): CostDay[] {
    const endMs = Date.parse(`${end}T00:00:00Z`)
    return Array.from({ length: count }, (_, i) => {
      const day = new Date(endMs - (count - i) * DAY).toISOString().slice(0, 10)
      const total = cost(i)
      return {
        day,
        total_cost: total,
        currency: 'USD',
        by_service: { 'Virtual Machines': +(total * 0.6).toFixed(2), Storage: +(total * 0.4).toFixed(2) },
      }
    })
  }
  const steady = (i: number) => 24 + (i % 3) // 24, 25, 26

  it('finds nothing in a steady month', () => {
    expect(findCostAnomaly({ rows: days(TODAY, 20, steady), today: TODAY, after: null })).toBeNull()
  })

  it('finds yesterday when it cost about twice a typical day', () => {
    const rows = days(TODAY, 20, steady)
    rows[rows.length - 1] = {
      ...rows[rows.length - 1],
      total_cost: 52,
      by_service: { 'Virtual Machines': 42, Storage: 10 },
    }
    const found = findCostAnomaly({ rows, today: TODAY, after: null })
    expect(found).toEqual({
      day: '2026-12-16',
      cost: 52,
      typical: 25,
      currency: 'USD',
      driver: 'Virtual Machines',
    })
  })

  it('never judges today, which is still filling in', () => {
    const rows = [
      ...days(TODAY, 20, steady),
      { day: TODAY, total_cost: 400, currency: 'USD', by_service: {} },
    ]
    expect(findCostAnomaly({ rows, today: TODAY, after: null })).toBeNull()
  })

  it('still sees a day that Azure restated upward two days later', () => {
    const rows = days(TODAY, 20, steady)
    rows[rows.length - 3] = { ...rows[rows.length - 3], total_cost: 80 }
    expect(findCostAnomaly({ rows, today: TODAY, after: null })?.day).toBe('2026-12-14')
  })

  it('does not look further back than the last three finished days', () => {
    const rows = days(TODAY, 20, steady)
    rows[rows.length - 4] = { ...rows[rows.length - 4], total_cost: 80 }
    expect(findCostAnomaly({ rows, today: TODAY, after: null })).toBeNull()
  })

  it('does not alert twice for a day it already alerted for', () => {
    const rows = days(TODAY, 20, steady)
    rows[rows.length - 1] = { ...rows[rows.length - 1], total_cost: 52 }
    expect(findCostAnomaly({ rows, today: TODAY, after: '2026-12-16' })).toBeNull()
    expect(findCostAnomaly({ rows, today: TODAY, after: '2026-12-15' })?.day).toBe('2026-12-16')
  })

  it('needs a week of history before it calls anything unusual', () => {
    const rows = days(TODAY, 6, steady)
    rows[rows.length - 1] = { ...rows[rows.length - 1], total_cost: 90 }
    expect(findCostAnomaly({ rows, today: TODAY, after: null })).toBeNull()
  })

  it('ignores a rise that is large in ratio and small in money', () => {
    const rows = days(TODAY, 20, () => 0.4)
    rows[rows.length - 1] = { ...rows[rows.length - 1], total_cost: 2.4 }
    expect(findCostAnomaly({ rows, today: TODAY, after: null })).toBeNull()
  })

  it('does not call a normal swing unusual on a subscription that always swings', () => {
    // Alternates 10 and 40: a 40 is nothing new here.
    const rows = days(TODAY, 20, (i) => (i % 2 === 0 ? 10 : 40))
    expect(findCostAnomaly({ rows, today: TODAY, after: null })).toBeNull()
  })

  it('names no driver when no one service explains the rise', () => {
    const rows = days(TODAY, 20, steady)
    rows[rows.length - 1] = {
      ...rows[rows.length - 1],
      total_cost: 60,
      by_service: { A: 12, B: 12, C: 12, D: 12, E: 12 },
    }
    expect(findCostAnomaly({ rows, today: TODAY, after: null })?.driver).toBeNull()
  })

  it('compares within one currency and ignores rows in another', () => {
    const rows = days(TODAY, 20, steady)
    rows.splice(5, 0, { day: '2026-11-30', total_cost: 9000, currency: 'EUR', by_service: {} })
    expect(findCostAnomaly({ rows, today: TODAY, after: null })).toBeNull()
  })
})

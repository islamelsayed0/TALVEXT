import { describe, expect, it } from 'vitest'

import {
  evaluateAzureAlerts,
  type AzureAlertConnection,
  type AzureAlertDeps,
  type AzureAlertStamp,
  type StoredCostRow,
} from '@/app/api/cron/check-monitors/azure-alerts'

// The alert step of the daily pull, driven with fakes: what it sends, in
// which order, and what it writes to the ledgers afterwards.

const DAY = 24 * 60 * 60 * 1000
const NOW = Date.parse('2026-12-17T11:00:00Z')
const TZ = 'America/New_York'
const CTX = { nowMs: NOW, pulled: true, timeZone: TZ, costsUrl: 'https://app.example.com/dashboard/costs' }

function connection(overrides: Partial<AzureAlertConnection> = {}): AzureAlertConnection {
  return {
    subscription_id: '0f8c1a2b-3c4d-4e6f-8a8b-9c0d1e2f7c41',
    credential_expires_at: null,
    credential_alerted_threshold: null,
    monthly_budget: null,
    budget_alerted_for_month: null,
    anomaly_alerted_for_day: null,
    ...overrides,
  }
}

/** A steady month so far: $25 a day from Nov 20 through Dec 16. */
function steadyRows(lastDayCost = 25): StoredCostRow[] {
  const rows: StoredCostRow[] = []
  for (let ms = Date.parse('2026-11-20T00:00:00Z'); ms <= Date.parse('2026-12-16T00:00:00Z'); ms += DAY) {
    rows.push({
      day: new Date(ms).toISOString().slice(0, 10),
      // numeric columns can arrive as strings; the step must cope
      total_cost: '25',
      currency: 'USD',
      by_service: { 'Virtual Machines': 15, Storage: '10', Broken: 'x' },
    })
  }
  rows[rows.length - 1] = { ...rows[rows.length - 1], total_cost: lastDayCost }
  return rows
}

function fakes(opts: { rows?: StoredCostRow[]; attempted?: boolean; readThrows?: boolean } = {}) {
  const sent: { subject: string; gate: string }[] = []
  const stamps: AzureAlertStamp[] = []
  let reads = 0
  const deps: AzureAlertDeps = {
    readCostRows: async () => {
      reads++
      if (opts.readThrows) throw new Error('database away')
      return opts.rows ?? steadyRows()
    },
    notify: async (message, gate) => {
      sent.push({ subject: message.email.subject, gate })
      return { attempted: opts.attempted ?? true }
    },
    stamp: async (columns) => {
      stamps.push(columns)
    },
  }
  return { deps, sent, stamps, reads: () => reads }
}

describe('evaluateAzureAlerts', () => {
  it('sends nothing and writes nothing on an ordinary day', async () => {
    const f = fakes()
    expect(await evaluateAzureAlerts(connection({ monthly_budget: 5000 }), CTX, f.deps)).toBe(0)
    expect(f.sent).toEqual([])
    expect(f.stamps).toEqual([])
  })

  it('sends the budget alert once the month passes the budget, and stamps the month', async () => {
    // Dec 1 to 16 at $25 is $400.
    const f = fakes()
    const n = await evaluateAzureAlerts(connection({ monthly_budget: 400 }), CTX, f.deps)
    expect(n).toBe(1)
    expect(f.sent).toEqual([
      { subject: '[Talvext] Azure spend passed the December budget', gate: 'always' },
    ])
    expect(f.stamps).toEqual([{ budget_alerted_for_month: '2026-12-01' }])
  })

  it('does not send the budget alert twice in a month', async () => {
    const f = fakes()
    const n = await evaluateAzureAlerts(
      connection({ monthly_budget: 400, budget_alerted_for_month: '2026-12-01' }),
      CTX,
      f.deps,
    )
    expect(n).toBe(0)
    expect(f.sent).toEqual([])
  })

  it('does not stamp a ledger when there was nowhere to send', async () => {
    const f = fakes({ attempted: false })
    const n = await evaluateAzureAlerts(connection({ monthly_budget: 400 }), CTX, f.deps)
    expect(n).toBe(0)
    expect(f.sent).toHaveLength(1)
    expect(f.stamps).toEqual([])
  })

  it('never compares a budget with a month Azure has not reported', async () => {
    // Only November rows: December's total is unknown, not zero and not over.
    const rows = steadyRows().filter((r) => r.day < '2026-12-01')
    const f = fakes({ rows })
    await evaluateAzureAlerts(connection({ monthly_budget: 1 }), CTX, f.deps)
    expect(f.sent).toEqual([])
  })

  it('warns about the password even when the pull failed, and reads no costs', async () => {
    const f = fakes()
    const n = await evaluateAzureAlerts(
      connection({
        credential_expires_at: new Date(NOW - DAY).toISOString(),
        monthly_budget: 1,
      }),
      { ...CTX, pulled: false },
      f.deps,
    )
    expect(n).toBe(1)
    expect(f.sent).toEqual([
      { subject: '[Talvext] The Azure password has expired', gate: 'emailOnOpen' },
    ])
    expect(f.stamps).toEqual([{ credential_alerted_threshold: 'expired' }])
    expect(f.reads()).toBe(0)
  })

  it('clears the expiry ledger once the password is far from expiring', async () => {
    const f = fakes()
    await evaluateAzureAlerts(
      connection({
        credential_expires_at: new Date(NOW + 300 * DAY).toISOString(),
        credential_alerted_threshold: 'expired',
      }),
      CTX,
      f.deps,
    )
    expect(f.sent).toEqual([])
    expect(f.stamps).toEqual([{ credential_alerted_threshold: null }])
  })

  it('sends an unusual day alert and remembers the day', async () => {
    const f = fakes({ rows: steadyRows(60) })
    const n = await evaluateAzureAlerts(connection(), CTX, f.deps)
    expect(n).toBe(1)
    expect(f.sent).toEqual([
      { subject: '[Talvext] An unusual day of Azure spend: Dec 16', gate: 'emailOnOpen' },
    ])
    expect(f.stamps).toEqual([{ anomaly_alerted_for_day: '2026-12-16' }])
  })

  it('writes every ledger in one stamp when several alerts go out together', async () => {
    const f = fakes({ rows: steadyRows(60) })
    const n = await evaluateAzureAlerts(
      connection({
        monthly_budget: 400,
        credential_expires_at: new Date(NOW + 2 * DAY).toISOString(),
      }),
      CTX,
      f.deps,
    )
    expect(n).toBe(3)
    expect(f.stamps).toEqual([
      {
        credential_alerted_threshold: '3d',
        budget_alerted_for_month: '2026-12-01',
        anomaly_alerted_for_day: '2026-12-16',
      },
    ])
  })

  it('still stamps what it already sent when reading the costs fails', async () => {
    const f = fakes({ readThrows: true })
    const n = await evaluateAzureAlerts(
      connection({ credential_expires_at: new Date(NOW + 10 * DAY).toISOString() }),
      CTX,
      f.deps,
    )
    expect(n).toBe(1)
    expect(f.stamps).toEqual([{ credential_alerted_threshold: '14d' }])
  })

  it('never throws, even when the stamp does', async () => {
    const f = fakes()
    f.deps.stamp = async () => {
      throw new Error('database away')
    }
    await expect(
      evaluateAzureAlerts(connection({ monthly_budget: 400 }), CTX, f.deps),
    ).resolves.toBe(1)
  })
})

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { CancelDeps } from '@/lib/db/subscription-cancellations'

/**
 * The daily second ask for subscription cancels that failed (migration 036,
 * docs/DECISIONS.md 2026-12-28): src/app/api/cron/collect-costs/
 * billing-recovery.ts, the step the cost collection job runs after its
 * heartbeat.
 *
 * What this file holds is the step's own promises: it never throws, it never
 * hangs on a Stripe that does not answer, it asks about the oldest first and
 * no more than it was given room for, and it removes what is no longer
 * needed without ever removing a cancel still owed.
 *
 * The database is a small in memory stand in for the two recovery tables.
 * The same queries are run against Postgres in
 * tests/isolation/billing-recovery-isolation.test.ts, and the route's side
 * (when the step is called, and with how much room) is in
 * tests/cost-collection-route.test.ts.
 */

const reportOpsError = vi.hoisted(() => vi.fn(async () => {}))
vi.mock('@/lib/ops/report', () => ({ reportOpsError }))
// The real Stripe half is never reached: every test hands in its own.
vi.mock('@/lib/billing/org-deletion', () => ({
  SUBSCRIPTION_CANCEL: {
    cancelSubscription: async () => {
      throw new Error('a test reached the real Stripe half')
    },
    reportCancelFailure: async () => {},
  },
}))

import {
  CANCEL_ATTEMPT_TIMEOUT_MS,
  CANCEL_RETRY_LIMIT,
  recoverBilling,
  withDeadline,
} from '@/app/api/cron/collect-costs/billing-recovery'

type Row = {
  subscription_id: string
  reason: string
  attempts: number
  last_attempt_at: string | null
  last_error: string | null
  done_at: string | null
}

const NOW = new Date('2026-12-28T06:12:00.000Z')
const daysAgo = (days: number) => new Date(NOW.getTime() - days * 86_400_000).toISOString()

function owed(id: string, lastAttemptAt: string | null, attempts = lastAttemptAt ? 1 : 0): Row {
  return {
    subscription_id: id,
    reason: 'org_deleted',
    attempts,
    last_attempt_at: lastAttemptAt,
    last_error: lastAttemptAt ? 'StripeConnectionError' : null,
    done_at: null,
  }
}

function fakeDb(seed: { cancellations?: Row[]; deleted?: Array<{ clerk_org_id: string; deleted_at: string }> }) {
  const state = {
    cancellations: (seed.cancellations ?? []).map((r) => ({ ...r })),
    deleted: (seed.deleted ?? []).map((r) => ({ ...r })),
  }
  const fail = { read: false, pruneDone: false, pruneGone: false }
  const reads: number[] = []
  const refused = { message: 'permission denied for table subscription_cancellations' }

  const db = {
    from(table: string) {
      if (table === 'subscription_cancellations') {
        return {
          select: () => ({
            is: () => ({
              order: () => ({
                async limit(n: number) {
                  reads.push(n)
                  if (fail.read) return { data: null, error: refused }
                  const outstanding = state.cancellations
                    .filter((c) => c.done_at === null)
                    // Never asked first, then the one asked longest ago.
                    .sort((a, b) =>
                      (a.last_attempt_at ?? '').localeCompare(b.last_attempt_at ?? ''),
                    )
                  return { data: outstanding.slice(0, n).map((c) => ({ ...c })), error: null }
                },
              }),
            }),
          }),
          update: (patch: Partial<Row>) => ({
            async eq(_column: string, id: string) {
              const row = state.cancellations.find((c) => c.subscription_id === id)
              if (row) Object.assign(row, patch)
              return { error: null }
            },
          }),
          delete: () => ({
            not: () => ({
              async lt(_column: string, cutoff: string) {
                if (fail.pruneDone) return { error: refused }
                state.cancellations = state.cancellations.filter(
                  (c) => c.done_at === null || c.done_at >= cutoff,
                )
                return { error: null }
              },
            }),
          }),
        }
      }
      if (table === 'deleted_organizations') {
        return {
          delete: () => ({
            async lt(_column: string, cutoff: string) {
              if (fail.pruneGone) return { error: refused }
              state.deleted = state.deleted.filter((d) => d.deleted_at >= cutoff)
              return { error: null }
            },
          }),
        }
      }
      throw new Error(`the recovery step touched ${table}`)
    },
  }
  return { db: db as unknown as Parameters<typeof recoverBilling>[0], state, fail, reads }
}

function stripe(answer: (id: string) => ReturnType<CancelDeps['cancelSubscription']>) {
  return {
    cancelSubscription: vi.fn(answer),
    reportCancelFailure: vi.fn<CancelDeps['reportCancelFailure']>(async () => {}),
  }
}

let logged: Array<{ event: string; outcome: string; detail?: Record<string, unknown> }>

beforeEach(() => {
  logged = []
  reportOpsError.mockClear()
  vi.spyOn(console, 'error').mockImplementation((line: unknown) => {
    logged.push(JSON.parse(String(line)))
  })
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('the allowance', () => {
  it('is a few asks a run, each given a few seconds, inside the job that carries it', () => {
    // The cost job runs for at most sixty seconds and its pulls stop
    // starting at thirty five. Every ask at its slowest must fit after that.
    expect(CANCEL_RETRY_LIMIT * CANCEL_ATTEMPT_TIMEOUT_MS).toBeLessThanOrEqual(20_000)
    expect(CANCEL_RETRY_LIMIT).toBeGreaterThanOrEqual(1)
  })
})

describe('recoverBilling', () => {
  it('asks Stripe again about what is owed, and closes what Stripe confirms', async () => {
    const { db, state } = fakeDb({
      cancellations: [owed('sub_a', daysAgo(1)), owed('sub_b', daysAgo(2))],
    })
    const s = stripe(async (id) => (id === 'sub_a' ? 'canceled' : 'already_ended'))

    const summary = await recoverBilling(db, { deps: s, now: NOW })

    expect(summary).toEqual({ owed: 2, done: 2, failed: 0 })
    for (const row of state.cancellations) {
      expect(row.done_at).not.toBeNull()
      expect(row.last_error).toBeNull()
      expect(row.attempts).toBe(2)
    }
    expect(s.reportCancelFailure).not.toHaveBeenCalled()
    expect(logged).toEqual([])
  })

  it('one that fails again stays owed, is reported again, and does not stop the next', async () => {
    const { db, state } = fakeDb({
      cancellations: [owed('sub_refused', daysAgo(3), 3), owed('sub_fine', daysAgo(1))],
    })
    const s = stripe(async (id) => {
      if (id === 'sub_refused') {
        throw Object.assign(new Error('text that must not be stored'), {
          type: 'StripeAPIError',
        })
      }
      return 'canceled'
    })

    const summary = await recoverBilling(db, { deps: s, now: NOW })

    expect(summary).toEqual({ owed: 2, done: 1, failed: 1 })
    const refused = state.cancellations.find((c) => c.subscription_id === 'sub_refused')!
    expect(refused).toMatchObject({ attempts: 4, last_error: 'StripeAPIError', done_at: null })
    expect(JSON.stringify(state)).not.toContain('text that must not be stored')
    expect(state.cancellations.find((c) => c.subscription_id === 'sub_fine')!.done_at).not.toBeNull()
    expect(s.reportCancelFailure).toHaveBeenCalledTimes(1)
    expect(s.reportCancelFailure.mock.calls[0][0]).toBe('sub_refused')
    expect(s.reportCancelFailure.mock.calls[0][2]).toBe('org_deleted')
  })

  it('a deployment with no Stripe key fails every ask, and says so by name', async () => {
    const { db, state } = fakeDb({ cancellations: [owed('sub_a', null)] })
    const s = stripe(async () => 'not_configured')

    const summary = await recoverBilling(db, { deps: s, now: NOW })

    expect(summary).toEqual({ owed: 1, done: 0, failed: 1 })
    expect(state.cancellations[0]).toMatchObject({
      attempts: 1,
      last_error: 'StripeNotConfigured',
      done_at: null,
    })
    expect(s.reportCancelFailure).toHaveBeenCalledTimes(1)
  })

  it('asks about the one waiting longest first and stops at its limit', async () => {
    const { db, state, reads } = fakeDb({
      cancellations: [
        owed('sub_yesterday', daysAgo(1)),
        owed('sub_never', null),
        owed('sub_last_week', daysAgo(7)),
        owed('sub_two_days', daysAgo(2)),
      ],
    })
    const s = stripe(async () => 'canceled')

    const summary = await recoverBilling(db, { deps: s, now: NOW, limit: 2 })

    expect(reads).toEqual([2])
    expect(summary).toEqual({ owed: 2, done: 2, failed: 0 })
    expect(s.cancelSubscription.mock.calls.map((c) => c[0])).toEqual(['sub_never', 'sub_last_week'])
    // The other two are untouched and come round on a later run.
    expect(
      state.cancellations.filter((c) => c.done_at === null).map((c) => c.subscription_id).sort(),
    ).toEqual(['sub_two_days', 'sub_yesterday'])
  })

  it('by default asks about no more than the allowance', async () => {
    const { db, reads } = fakeDb({
      cancellations: Array.from({ length: 9 }, (_, i) => owed(`sub_${i}`, daysAgo(i + 1))),
    })
    const s = stripe(async () => 'canceled')
    const summary = await recoverBilling(db, { deps: s, now: NOW })
    expect(reads).toEqual([CANCEL_RETRY_LIMIT])
    expect(summary!.owed).toBe(CANCEL_RETRY_LIMIT)
    expect(s.cancelSubscription).toHaveBeenCalledTimes(CANCEL_RETRY_LIMIT)
  })

  it('with no room it reads nothing and asks nothing, and still tidies up', async () => {
    const { db, state, reads } = fakeDb({
      cancellations: [owed('sub_a', daysAgo(1))],
      deleted: [{ clerk_org_id: 'org_old', deleted_at: daysAgo(40) }],
    })
    const s = stripe(async () => 'canceled')

    const summary = await recoverBilling(db, { deps: s, now: NOW, limit: 0 })

    expect(summary).toEqual({ owed: 0, done: 0, failed: 0 })
    expect(reads).toEqual([])
    expect(s.cancelSubscription).not.toHaveBeenCalled()
    expect(state.cancellations[0].done_at).toBeNull()
    expect(state.deleted).toEqual([])
  })

  it('a Stripe that never answers costs one ask its few seconds, not the run', async () => {
    vi.useFakeTimers()
    const { db, state } = fakeDb({
      cancellations: [owed('sub_hangs', daysAgo(2)), owed('sub_fine', daysAgo(1))],
    })
    const s = stripe((id) =>
      id === 'sub_hangs' ? new Promise<never>(() => {}) : Promise.resolve('canceled' as const),
    )

    const running = recoverBilling(db, { deps: s, now: NOW, timeoutMs: 4_000 })
    await vi.advanceTimersByTimeAsync(4_000)
    const summary = await running

    expect(summary).toEqual({ owed: 2, done: 1, failed: 1 })
    expect(state.cancellations.find((c) => c.subscription_id === 'sub_hangs')).toMatchObject({
      last_error: 'CancelTimedOut',
      done_at: null,
    })
    expect(state.cancellations.find((c) => c.subscription_id === 'sub_fine')!.done_at).not.toBeNull()
  })

  it('never throws when the table cannot be read: null, logged, and reported to the operator', async () => {
    const { db, fail } = fakeDb({ cancellations: [owed('sub_a', daysAgo(1))] })
    fail.read = true
    const s = stripe(async () => 'canceled')

    const summary = await recoverBilling(db, { deps: s, now: NOW })
    await vi.waitFor(() => expect(reportOpsError).toHaveBeenCalledTimes(1))

    expect(summary).toBeNull()
    expect(s.cancelSubscription).not.toHaveBeenCalled()
    expect(logged).toEqual([
      expect.objectContaining({
        event: 'cron.costs.cancellations_failed',
        outcome: 'failed',
        detail: { error: 'permission denied for table subscription_cancellations' },
      }),
    ])
    expect(reportOpsError).toHaveBeenCalledWith(
      expect.objectContaining({ event: 'cron.costs.cancellations_failed' }),
    )
  })

  it('never throws when the tidy up fails, and keeps the answer it already has', async () => {
    const { db, fail } = fakeDb({ cancellations: [owed('sub_a', daysAgo(1))] })
    fail.pruneDone = true
    const s = stripe(async () => 'canceled')

    const summary = await recoverBilling(db, { deps: s, now: NOW })

    expect(summary).toEqual({ owed: 1, done: 1, failed: 0 })
    expect(logged.map((l) => l.event)).toEqual(['cron.costs.cancellations_failed'])
    // A failed tidy up is logged. It is not worth waking a person for.
    await new Promise((resolve) => setImmediate(resolve))
    expect(reportOpsError).not.toHaveBeenCalled()
  })
})

describe('what is removed, and what never is', () => {
  it('finished cancels and deleted organization ids go after thirty days', async () => {
    const { db, state } = fakeDb({
      cancellations: [
        { ...owed('sub_done_old', daysAgo(40)), done_at: daysAgo(31) },
        { ...owed('sub_done_recent', daysAgo(40)), done_at: daysAgo(29) },
        owed('sub_owed_for_months', daysAgo(1), 90),
      ],
      deleted: [
        { clerk_org_id: 'org_old', deleted_at: daysAgo(31) },
        { clerk_org_id: 'org_recent', deleted_at: daysAgo(29) },
      ],
    })
    // Stripe still refuses the old debt, so it stays owed through this run.
    const s = stripe(async () => {
      throw new Error('still refused')
    })

    await recoverBilling(db, { deps: s, now: NOW })

    expect(state.cancellations.map((c) => c.subscription_id).sort()).toEqual([
      'sub_done_recent',
      'sub_owed_for_months',
    ])
    expect(state.deleted.map((d) => d.clerk_org_id)).toEqual(['org_recent'])
  })
})

describe('withDeadline', () => {
  const base = (cancel: CancelDeps['cancelSubscription']): CancelDeps => ({
    cancelSubscription: cancel,
    reportCancelFailure: async () => {},
  })

  it('passes an answer and a refusal straight through', async () => {
    await expect(
      withDeadline(base(async () => 'already_ended'), 1_000).cancelSubscription('sub_a'),
    ).resolves.toBe('already_ended')
    const refusal = new Error('refused')
    await expect(
      withDeadline(
        base(async () => {
          throw refusal
        }),
        1_000,
      ).cancelSubscription('sub_a'),
    ).rejects.toBe(refusal)
  })

  it('gives up by name when the time is used, and leaves no timer behind when it is not', async () => {
    vi.useFakeTimers()
    const hung = withDeadline(base(() => new Promise<never>(() => {})), 2_500).cancelSubscription(
      'sub_a',
    )
    const outcome = hung.catch((err: Error) => err.name)
    await vi.advanceTimersByTimeAsync(2_500)
    expect(await outcome).toBe('CancelTimedOut')

    await withDeadline(base(async () => 'canceled'), 2_500).cancelSubscription('sub_b')
    expect(vi.getTimerCount()).toBe(0)
  })

  it('keeps the report half as it was handed in', () => {
    const deps = base(async () => 'canceled')
    expect(withDeadline(deps, 1_000).reportCancelFailure).toBe(deps.reportCancelFailure)
  })
})

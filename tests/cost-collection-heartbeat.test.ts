import { beforeEach, describe, expect, it, vi } from 'vitest'

import {
  COST_COLLECTION_INTERVAL_SECONDS,
  COST_COLLECTION_STALE_AFTER_SECONDS,
  costCollectionFreshness,
} from '@/lib/cloud/collection-heartbeat'
import {
  jobFreshness,
  SWEEP_STALE_AFTER_SECONDS,
  sweepFreshness,
} from '@/lib/monitoring/heartbeat'

/**
 * Is cloud cost collection alive: the decision table, and the two reads of
 * the heartbeat table.
 *
 * Cost collection has its own row in platform_heartbeat (migration 032) and
 * its own threshold, because it runs once a day where the sweep runs every
 * five minutes. Two things are worth holding still here. The threshold must
 * forgive one missed day and the hour of drift the schedule allows, or the
 * reading flaps. And each read must name its own row: the table used to
 * hold one, a read with no filter would now see two, and a monitoring answer
 * read off the cost row would be exactly the confusion the split removed.
 */

const NOW = Date.parse('2026-12-26T12:00:00.000Z')
const HOUR = 60 * 60

/** An ISO timestamp `seconds` before NOW. */
function ago(seconds: number): string {
  return new Date(NOW - seconds * 1000).toISOString()
}

describe('costCollectionFreshness', () => {
  it('reports never before the job has stamped', () => {
    expect(costCollectionFreshness(null, NOW)).toEqual({ state: 'never' })
  })

  it('reports never rather than throwing when the stored value is unparseable', () => {
    expect(costCollectionFreshness('not a timestamp', NOW)).toEqual({ state: 'never' })
  })

  it('is fresh right after a run', () => {
    expect(costCollectionFreshness(ago(0), NOW)).toEqual({ state: 'fresh', ageSeconds: 0 })
  })

  it('is fresh a full day and the hour of schedule drift later', () => {
    // Two consecutive daily runs can sit this far apart with nothing wrong.
    const f = costCollectionFreshness(ago(25 * HOUR), NOW)
    expect(f.state).toBe('fresh')
  })

  it('is still fresh after one missed day, drift included', () => {
    // Day one ran at the top of its hour, day two did not run, day three is
    // about to run at the end of its hour.
    const f = costCollectionFreshness(ago(49 * HOUR), NOW)
    expect(f.state).toBe('fresh')
  })

  it('is fresh one second before the threshold and stale exactly at it', () => {
    expect(costCollectionFreshness(ago(COST_COLLECTION_STALE_AFTER_SECONDS - 1), NOW).state).toBe(
      'fresh',
    )
    expect(costCollectionFreshness(ago(COST_COLLECTION_STALE_AFTER_SECONDS), NOW)).toEqual({
      state: 'stale',
      ageSeconds: COST_COLLECTION_STALE_AFTER_SECONDS,
    })
  })

  it('is stale after two missed days', () => {
    expect(costCollectionFreshness(ago(73 * HOUR), NOW).state).toBe('stale')
  })

  it('clamps a future timestamp to zero rather than reporting a negative age', () => {
    expect(costCollectionFreshness(new Date(NOW + 30_000).toISOString(), NOW)).toEqual({
      state: 'fresh',
      ageSeconds: 0,
    })
  })

  it('forgives one missed run but not two, whatever the constants are changed to', () => {
    // One missed run, with an hour of drift either side, must stay fresh.
    expect(COST_COLLECTION_STALE_AFTER_SECONDS).toBeGreaterThan(
      2 * COST_COLLECTION_INTERVAL_SECONDS + HOUR,
    )
    // Two missed runs must not.
    expect(COST_COLLECTION_STALE_AFTER_SECONDS).toBeLessThan(3 * COST_COLLECTION_INTERVAL_SECONDS)
  })

  it('does not borrow the sweep threshold: a day old cost run is fresh, a day old sweep is not', () => {
    const dayOld = ago(24 * HOUR)
    expect(costCollectionFreshness(dayOld, NOW).state).toBe('fresh')
    expect(sweepFreshness(dayOld, NOW).state).toBe('stale')
  })
})

describe('jobFreshness, the reading both jobs share', () => {
  it('judges against the threshold it is handed', () => {
    expect(jobFreshness(ago(100), NOW, 101).state).toBe('fresh')
    expect(jobFreshness(ago(100), NOW, 100).state).toBe('stale')
  })

  it('is what sweepFreshness is, at the sweep threshold', () => {
    for (const seconds of [0, 600, SWEEP_STALE_AFTER_SECONDS - 1, SWEEP_STALE_AFTER_SECONDS, 86_400]) {
      expect(sweepFreshness(ago(seconds), NOW)).toEqual(
        jobFreshness(ago(seconds), NOW, SWEEP_STALE_AFTER_SECONDS),
      )
    }
    expect(sweepFreshness(null, NOW)).toEqual({ state: 'never' })
  })
})

// ---------------------------------------------------------------------------
// The database reads. The clients are replaced by a stand in that records
// which table, which columns and which row were asked for, and answers with
// whatever the test set.

const answer = vi.hoisted(() => ({
  rows: {} as Record<string, { last_run_at: string | null } | null>,
  error: null as { message: string } | null,
  asked: [] as Array<{ client: string; table: string; columns: string; column: string; id: string }>,
}))

vi.mock('@/lib/db/client', () => {
  const standIn = (client: string) => ({
    from: (table: string) => ({
      select: (columns: string) => ({
        eq: (column: string, id: string) => ({
          maybeSingle: async () => {
            answer.asked.push({ client, table, columns, column, id })
            if (answer.error) return { data: null, error: answer.error }
            return { data: answer.rows[id] ?? null, error: null }
          },
        }),
      }),
    }),
  })
  return {
    createOrgScopedClient: async () => ({ client: standIn('session'), orgId: 'not-used' }),
    createAnonClient: () => standIn('anon'),
  }
})

const { readCostCollectionHeartbeat, readPublicSweepFreshness, readSweepHeartbeat } = await import(
  '@/lib/db/heartbeat'
)

describe('readCostCollectionHeartbeat', () => {
  beforeEach(() => {
    answer.rows = {}
    answer.error = null
    answer.asked = []
  })

  it('reads the cost row, by name, with the signed in session', async () => {
    answer.rows = { costs: { last_run_at: ago(3 * HOUR) }, sweep: { last_run_at: ago(60) } }
    const freshness = await readCostCollectionHeartbeat(NOW)
    expect(freshness).toEqual({ state: 'fresh', ageSeconds: 3 * HOUR })
    expect(answer.asked).toEqual([
      {
        client: 'session',
        table: 'platform_heartbeat',
        columns: 'last_run_at',
        column: 'id',
        id: 'costs',
      },
    ])
  })

  it('judges the cost row by the cost threshold, not the sweep one', async () => {
    // A day old: long dead for a five minute sweep, normal for a daily job.
    answer.rows = { costs: { last_run_at: ago(24 * HOUR) } }
    expect((await readCostCollectionHeartbeat(NOW)).state).toBe('fresh')
  })

  it('is stale when the job has not run for more than two days', async () => {
    answer.rows = { costs: { last_run_at: ago(60 * HOUR) } }
    expect(await readCostCollectionHeartbeat(NOW)).toEqual({
      state: 'stale',
      ageSeconds: 60 * HOUR,
    })
  })

  it('is never when the job has not stamped yet', async () => {
    answer.rows = { costs: { last_run_at: null } }
    expect(await readCostCollectionHeartbeat(NOW)).toEqual({ state: 'never' })
  })

  it('is never when the row is missing, as before migration 032 is applied', async () => {
    answer.rows = { sweep: { last_run_at: ago(60) } }
    expect(await readCostCollectionHeartbeat(NOW)).toEqual({ state: 'never' })
  })

  it('is never when the read fails: an unreadable heartbeat is not evidence of health', async () => {
    answer.rows = { costs: { last_run_at: ago(60) } }
    answer.error = { message: 'database said no' }
    expect(await readCostCollectionHeartbeat(NOW)).toEqual({ state: 'never' })
  })

  it('is not moved by the sweep row, however fresh that is', async () => {
    answer.rows = { costs: { last_run_at: ago(60 * HOUR) }, sweep: { last_run_at: ago(1) } }
    expect((await readCostCollectionHeartbeat(NOW)).state).toBe('stale')
  })
})

describe('the monitoring reads still name the sweep row', () => {
  beforeEach(() => {
    answer.rows = {}
    answer.error = null
    answer.asked = []
  })

  it('the dashboard read asks for the sweep row and is not moved by the cost row', async () => {
    answer.rows = { costs: { last_run_at: ago(1) }, sweep: { last_run_at: ago(2 * HOUR) } }
    expect((await readSweepHeartbeat(NOW)).state).toBe('stale')
    expect(answer.asked.map((a) => a.id)).toEqual(['sweep'])
  })

  it('the public read asks for the sweep row, as anon', async () => {
    answer.rows = { costs: { last_run_at: ago(60 * HOUR) }, sweep: { last_run_at: ago(30) } }
    expect(await readPublicSweepFreshness(NOW)).toEqual({ state: 'fresh', ageSeconds: 30 })
    expect(answer.asked).toEqual([
      { client: 'anon', table: 'platform_heartbeat', columns: 'last_run_at', column: 'id', id: 'sweep' },
    ])
  })
})

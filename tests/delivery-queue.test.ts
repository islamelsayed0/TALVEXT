import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { createDeliveryQueue } from '@/lib/notifications/delivery-queue'

/**
 * The queue every alert of a monitoring sweep goes out through.
 *
 * Its whole purpose is what it refuses to do: it never makes the caller wait
 * when a job is added, it never runs more than its limit at once, and it
 * never waits past the budget it is given. A job here is a function that
 * takes some time, so the suite runs on fake timers and no network.
 */

/** A job that takes `ms`, and a record of when it began and ended. */
function timedJobs() {
  const log: string[] = []
  let running = 0
  let peak = 0
  const job = (name: string, ms: number) => async () => {
    running++
    peak = Math.max(peak, running)
    log.push(`start ${name} @${Date.now()}`)
    await new Promise((resolve) => setTimeout(resolve, ms))
    running--
    log.push(`end ${name} @${Date.now()}`)
  }
  return { job, log, peak: () => peak }
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(0)
})

afterEach(() => {
  vi.useRealTimers()
})

describe('createDeliveryQueue', () => {
  it('add returns at once and the job runs behind it', async () => {
    const queue = createDeliveryQueue({ concurrency: 2 })
    const { job, log } = timedJobs()

    queue.add(job('a', 5_000))
    // Nothing was awaited: the caller is still at time zero.
    expect(Date.now()).toBe(0)

    await vi.advanceTimersByTimeAsync(0)
    expect(log).toEqual(['start a @0'])
  })

  it('never runs more than its limit at once, and starts the next as one ends', async () => {
    const queue = createDeliveryQueue({ concurrency: 2 })
    const { job, log, peak } = timedJobs()
    for (const name of ['a', 'b', 'c', 'd', 'e']) queue.add(job(name, 1_000))

    const drained = queue.drain(60_000)
    await vi.advanceTimersByTimeAsync(60_000)

    expect(peak()).toBe(2)
    // Each slot is refilled the moment its job ends.
    expect(log).toEqual([
      'start a @0',
      'start b @0',
      'end a @1000',
      'start c @1000',
      'end b @1000',
      'start d @1000',
      'end c @2000',
      'start e @2000',
      'end d @2000',
      'end e @3000',
    ])
    expect(await drained).toEqual({ started: 5, finished: 5, unfinished: 0, dropped: 0 })
  })

  it('drain comes back as soon as the work is done, not when the budget ends', async () => {
    const queue = createDeliveryQueue({ concurrency: 5 })
    const { job } = timedJobs()
    queue.add(job('a', 200))
    queue.add(job('b', 300))

    let doneAt = -1
    void queue.drain(12_000).then(() => {
      doneAt = Date.now()
    })
    await vi.advanceTimersByTimeAsync(12_000)

    expect(doneAt).toBe(300)
  })

  it('drain on an empty queue does not wait at all', async () => {
    const queue = createDeliveryQueue({ concurrency: 5 })
    expect(await queue.drain(12_000)).toEqual({
      started: 0,
      finished: 0,
      unfinished: 0,
      dropped: 0,
    })
    expect(Date.now()).toBe(0)
  })

  it('stops waiting when the budget ends: what never started is dropped, what is running is left', async () => {
    const queue = createDeliveryQueue({ concurrency: 2 })
    const { job, log } = timedJobs()
    // Six seconds each, two at a time, ten seconds of budget: the first pair
    // finishes, the second pair is still running, the fifth never starts.
    for (const name of ['a', 'b', 'c', 'd', 'e']) queue.add(job(name, 6_000))

    let summary: unknown
    let doneAt = -1
    void queue.drain(10_000).then((s) => {
      summary = s
      doneAt = Date.now()
    })
    await vi.advanceTimersByTimeAsync(30_000)

    expect(doneAt).toBe(10_000)
    expect(summary).toEqual({ started: 4, finished: 2, unfinished: 2, dropped: 1 })
    // The dropped job never ran, not even after the ones ahead of it ended.
    expect(log.some((line) => line.startsWith('start e'))).toBe(false)
  })

  it('a job that never comes back cannot hold the drain', async () => {
    const queue = createDeliveryQueue({ concurrency: 1 })
    queue.add(() => new Promise<void>(() => {}))
    queue.add(async () => {})

    let summary: unknown
    void queue.drain(12_000).then((s) => {
      summary = s
    })
    await vi.advanceTimersByTimeAsync(12_000)

    expect(summary).toEqual({ started: 1, finished: 0, unfinished: 1, dropped: 1 })
  })

  it('with no budget left it does not wait, and drops what has not started', async () => {
    const queue = createDeliveryQueue({ concurrency: 1 })
    const { job } = timedJobs()
    queue.add(job('a', 5_000))
    queue.add(job('b', 5_000))

    expect(await queue.drain(0)).toEqual({ started: 1, finished: 0, unfinished: 1, dropped: 1 })
    expect(Date.now()).toBe(0)
  })

  it('a job that throws is counted as finished and does not stop the next one', async () => {
    const queue = createDeliveryQueue({ concurrency: 1 })
    const ran: string[] = []
    queue.add(() => {
      throw new Error('before the first await')
    })
    queue.add(async () => {
      throw new Error('after it')
    })
    queue.add(async () => {
      ran.push('third')
    })

    const drained = queue.drain(1_000)
    await vi.advanceTimersByTimeAsync(1_000)

    expect(await drained).toEqual({ started: 3, finished: 3, unfinished: 0, dropped: 0 })
    expect(ran).toEqual(['third'])
  })

  it('refuses work once it has been drained, and counts it', async () => {
    const queue = createDeliveryQueue({ concurrency: 1 })
    await queue.drain(0)
    let ran = false
    queue.add(async () => {
      ran = true
    })
    await vi.advanceTimersByTimeAsync(1_000)

    expect(ran).toBe(false)
    expect(await queue.drain(0)).toEqual({ started: 0, finished: 0, unfinished: 0, dropped: 1 })
  })
})

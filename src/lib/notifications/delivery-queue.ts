/**
 * Where the monitoring sweep puts every alert it has to send, so that no
 * channel can hold the sweep.
 *
 * The sweep used to await each alert where the incident was written: one
 * monitor at a time, one channel after another. A Slack that answered slowly
 * cost five seconds per incident, a dozen incidents cost the whole sixty the
 * route has, and the work that came after (certificates, the remaining
 * monitors, pruning, the rollups, the heartbeat stamp) never ran.
 *
 * Three rules replace that.
 *
 *   - add() never waits. A job starts at once if a slot is free and otherwise
 *     takes its turn, so the sweep goes straight on to its next database
 *     write. Alerts go out while the remaining checks run.
 *   - At most `concurrency` jobs run at a time.
 *   - drain(budgetMs) is the only place the sweep waits, and it waits at most
 *     budgetMs. When the budget ends, a job that never started is dropped and
 *     a job still running is left behind: the sweep stops waiting for it.
 *
 * Nothing here remembers a dropped job. The caller logs the counts drain()
 * returns, and that line is the record. The one alert that does come back by
 * itself is the maintenance window catch up, because the sweep finds it again
 * from the incident row (see runSuppressionCatchUp in the sweep route).
 *
 * No network, no database and no clock of its own beyond setTimeout, so the
 * unit suite drives it with fake timers.
 */

export type DeliverySummary = {
  /** Jobs that began. */
  started: number
  /** Jobs that began and came back, whatever the channel answered. */
  finished: number
  /** Jobs still running when the sweep stopped waiting. Sent or not: unknown. */
  unfinished: number
  /** Jobs that never began. Nothing was sent for these. */
  dropped: number
}

export type DeliveryQueue = {
  add: (job: () => Promise<void>) => void
  drain: (budgetMs: number) => Promise<DeliverySummary>
}

export function createDeliveryQueue(options: { concurrency: number }): DeliveryQueue {
  const waiting: Array<() => Promise<void>> = []
  let active = 0
  let started = 0
  let finished = 0
  let dropped = 0
  let closed = false
  let wakeDrain: (() => void) | null = null

  const idle = () => active === 0 && waiting.length === 0

  const pump = () => {
    while (!closed && active < options.concurrency && waiting.length > 0) {
      const job = waiting.shift()!
      active++
      started++
      // Through then() so a job that throws before its first await is caught
      // the same way as one that rejects. Jobs are written never to throw;
      // this is what keeps a mistake in one from stopping the rest.
      void Promise.resolve()
        .then(job)
        .catch(() => {})
        .then(() => {
          active--
          finished++
          pump()
          if (idle()) wakeDrain?.()
        })
    }
  }

  return {
    add(job) {
      if (closed) {
        dropped++
        return
      }
      waiting.push(job)
      pump()
    },

    async drain(budgetMs) {
      if (!idle() && budgetMs > 0) {
        let timer: ReturnType<typeof setTimeout> | undefined
        await new Promise<void>((resolve) => {
          wakeDrain = resolve
          timer = setTimeout(resolve, budgetMs)
        })
        clearTimeout(timer)
        wakeDrain = null
      }
      closed = true
      dropped += waiting.length
      waiting.length = 0
      return { started, finished, unfinished: active, dropped }
    },
  }
}

import { describe, expect, it } from 'vitest'

import {
  buildHandledToday,
  buildNeedsYou,
  checkedLabel,
  clockLabel,
  dayOrClockLabel,
  handledSentence,
  incidentSentence,
  inProgressCount,
  spanWords,
  splitNeedsYou,
  ticketOrigin,
  todayHeadline,
  unconfirmedDown,
  watchingDetail,
} from '../src/app/dashboard/_today/lib'

// Today answers one question: does anything need me? Its logic is pure so the
// answer is a deterministic function of rows the page already fetched, and so
// these tests can pin the cases where a careless answer would be a false one.

const incident = (over: Partial<{
  id: string
  monitorName: string
  opened_at: string
  reopenCount: number
}> = {}) => ({
  id: 'inc-1',
  monitorName: 'Booking site',
  opened_at: '2026-12-24T14:02:00Z',
  reopenCount: 0,
  ...over,
})

const ticket = (over: Partial<{
  id: string
  title: string
  description: string
  submitted_by: string
  status: string
  created_at: string
  incident_id: string | null
  conversation_id: string | null
}> = {}) => ({
  submitted_by: 'user_dana',
  id: 'tkt-1',
  title: 'New mouse for Dana',
  description: 'The scroll wheel stopped working.',
  status: 'open',
  created_at: '2026-12-22T15:00:00Z',
  incident_id: null,
  conversation_id: null,
  ...over,
})

describe('buildNeedsYou', () => {
  it('lists open incidents first, newest outage first', () => {
    const items = buildNeedsYou({
      openIncidents: [
        incident({ id: 'old', opened_at: '2026-12-24T09:00:00Z' }),
        incident({ id: 'new', opened_at: '2026-12-24T14:00:00Z' }),
      ],
      tickets: [ticket()],
    })
    expect(items.map((i) => `${i.kind}:${i.id}`)).toEqual([
      'incident:new',
      'incident:old',
      'ticket:tkt-1',
    ])
  })

  it('lists open tickets longest waiting first', () => {
    const items = buildNeedsYou({
      openIncidents: [],
      tickets: [
        ticket({ id: 'recent', created_at: '2026-12-24T10:00:00Z' }),
        ticket({ id: 'oldest', created_at: '2026-12-20T10:00:00Z' }),
      ],
    })
    expect(items.map((i) => i.id)).toEqual(['oldest', 'recent'])
  })

  it('leaves out tickets that are in progress, resolved or canceled', () => {
    const items = buildNeedsYou({
      openIncidents: [],
      tickets: [
        ticket({ id: 'a', status: 'in_progress' }),
        ticket({ id: 'b', status: 'resolved' }),
        ticket({ id: 'c', status: 'canceled' }),
      ],
    })
    expect(items).toEqual([])
  })

  it('folds a ticket raised for an open outage into the outage row', () => {
    const items = buildNeedsYou({
      openIncidents: [incident({ id: 'inc-1' })],
      tickets: [
        ticket({ id: 'linked-open', incident_id: 'inc-1' }),
        ticket({ id: 'linked-wip', incident_id: 'inc-1', status: 'in_progress' }),
        ticket({ id: 'linked-done', incident_id: 'inc-1', status: 'resolved' }),
      ],
    })
    expect(items).toHaveLength(1)
    expect(items[0]).toMatchObject({ kind: 'incident', id: 'inc-1', linkedTickets: 2 })
  })

  it('still lists a ticket whose outage has already resolved', () => {
    const items = buildNeedsYou({
      openIncidents: [],
      tickets: [ticket({ id: 'orphan', incident_id: 'inc-gone' })],
    })
    expect(items).toHaveLength(1)
    expect(items[0]).toMatchObject({
      kind: 'ticket',
      id: 'orphan',
      source: 'From incident',
      description: 'The scroll wheel stopped working.',
      submittedBy: 'user_dana',
    })
  })

  it('carries the title, the start time and the reopen count', () => {
    const [row] = buildNeedsYou({
      openIncidents: [incident({ reopenCount: 2 })],
      tickets: [],
    })
    expect(row).toEqual({
      kind: 'incident',
      id: 'inc-1',
      title: 'Booking site',
      since: '2026-12-24T14:02:00Z',
      linkedTickets: 0,
      reopenCount: 2,
    })
  })
})

describe('inProgressCount', () => {
  it('counts tickets somebody has picked up', () => {
    expect(
      inProgressCount({
        openIncidentIds: [],
        tickets: [
          ticket({ id: 'a', status: 'in_progress' }),
          ticket({ id: 'b', status: 'in_progress' }),
          ticket({ id: 'c', status: 'open' }),
          ticket({ id: 'd', status: 'resolved' }),
        ],
      }),
    ).toBe(2)
  })

  it('does not count a ticket that is already part of an open outage row', () => {
    // buildNeedsYou folds this ticket into the outage. Counting it here too
    // would say the same thing twice on one screen.
    const tickets = [
      ticket({ id: 'linked', status: 'in_progress', incident_id: 'inc-1' }),
      ticket({ id: 'free', status: 'in_progress' }),
    ]
    expect(inProgressCount({ openIncidentIds: ['inc-1'], tickets })).toBe(1)
    const [row] = buildNeedsYou({ openIncidents: [incident()], tickets })
    expect(row).toMatchObject({ kind: 'incident', linkedTickets: 1 })
  })

  it('counts it again once the outage has resolved', () => {
    expect(
      inProgressCount({
        openIncidentIds: [],
        tickets: [
          ticket({ id: 'linked', status: 'in_progress', incident_id: 'inc-1' }),
        ],
      }),
    ).toBe(1)
  })
})

describe('watchingDetail', () => {
  it('promises a recheck only while monitoring is running', () => {
    expect(watchingDetail(false)).toBe(
      'Failed the last check. Talvext is checking again.',
    )
    // When the sweep has stopped nothing is being rechecked, so the row must
    // not say that it is.
    expect(watchingDetail(true)).toBe(
      'Failed the last check before monitoring stopped.',
    )
    expect(watchingDetail(true)).not.toContain('checking again')
  })
})

describe('buildHandledToday', () => {
  // 17:00 UTC on Dec 24 is noon in New York.
  const nowMs = Date.parse('2026-12-24T17:00:00Z')
  const timeZone = 'America/New_York'
  const resolved = (id: string, opened_at: string, resolved_at: string | null) => ({
    id,
    monitorName: `Monitor ${id}`,
    opened_at,
    resolved_at,
  })

  it('keeps what recovered today, newest first, with how long it was down', () => {
    const { items, capped } = buildHandledToday({
      resolvedIncidents: [
        resolved('early', '2026-12-24T13:00:00Z', '2026-12-24T13:06:00Z'),
        resolved('late', '2026-12-24T15:00:00Z', '2026-12-24T15:30:00Z'),
        resolved('yesterday', '2026-12-23T15:00:00Z', '2026-12-23T15:30:00Z'),
        resolved('never', '2026-12-24T15:00:00Z', null),
      ],
      nowMs,
      timeZone,
      fetchLimit: 25,
    })
    expect(items.map((i) => i.id)).toEqual(['late', 'early'])
    expect(items[1]).toEqual({
      id: 'early',
      title: 'Monitor early',
      durationMs: 6 * 60_000,
      at: '2026-12-24T13:06:00Z',
    })
    expect(capped).toBe(false)
  })

  it('reads "today" on the organization clock, not the UTC one', () => {
    // 04:50 UTC on Dec 24 is 11:50 PM on Dec 23 in New York: already today in
    // UTC, still yesterday for the people who work there.
    const { items } = buildHandledToday({
      resolvedIncidents: [
        resolved('late-last-night', '2026-12-24T04:40:00Z', '2026-12-24T04:50:00Z'),
        resolved('just-after-midnight', '2026-12-24T05:01:00Z', '2026-12-24T05:05:00Z'),
      ],
      nowMs,
      timeZone,
      fetchLimit: 25,
    })
    expect(items.map((i) => i.id)).toEqual(['just-after-midnight'])
  })

  it('says the count is capped when every fetched row is from today', () => {
    const rows = Array.from({ length: 3 }, (_, n) =>
      resolved(`r${n}`, '2026-12-24T13:00:00Z', `2026-12-24T14:0${n}:00Z`),
    )
    expect(
      buildHandledToday({ resolvedIncidents: rows, nowMs, timeZone, fetchLimit: 3 })
        .capped,
    ).toBe(true)
    // A full page that reaches back before today is a complete answer.
    const mixed = [
      ...rows.slice(0, 2),
      resolved('old', '2026-12-20T13:00:00Z', '2026-12-20T14:00:00Z'),
    ]
    expect(
      buildHandledToday({ resolvedIncidents: mixed, nowMs, timeZone, fetchLimit: 3 })
        .capped,
    ).toBe(false)
  })
})

describe('unconfirmedDown', () => {
  it('names monitors that failed a check but have no open incident', () => {
    expect(
      unconfirmedDown({
        monitors: [
          { id: 'm1', name: 'Booking site', status: 'down' },
          { id: 'm2', name: 'Mail', status: 'down' },
          { id: 'm3', name: 'Wiki', status: 'up' },
          { id: 'm4', name: 'Old box', status: 'paused' },
        ],
        openIncidentMonitorIds: ['m1'],
      }),
    ).toEqual(['Mail'])
  })
})

describe('todayHeadline', () => {
  const base = {
    down: 0,
    waiting: 0,
    inProgress: 0,
    handled: 0,
    handledCapped: false,
    watching: [] as string[],
    monitors: 4,
    sweepStale: false,
  }

  /**
   * The same regression guard the Overview carried. When the sweep stops,
   * every monitor keeps its last known status, so a headline computed from
   * that data would say all is well while nothing is being checked.
   */
  it('never says calm when monitoring has not run recently', () => {
    const h = todayHeadline({ ...base, sweepStale: true })
    expect(h.tone).toBe('unknown')
    expect(h.title).toBe('System health is unknown')
    expect(h.title).not.toBe('All calm')
    expect(h.subtitle).toContain('stale')
    expect(h.accent).toBeNull()
  })

  it('names nothing and promises nothing when stale', () => {
    const h = todayHeadline({
      ...base,
      down: 1,
      watching: ['Mail'],
      sweepStale: true,
    })
    expect(h.subtitle).not.toContain('Mail')
    expect(h.subtitle).not.toContain('checking again')
  })

  it('puts staleness ahead of everything else', () => {
    const h = todayHeadline({ ...base, down: 2, waiting: 1, sweepStale: true })
    expect(h.tone).toBe('unknown')
  })

  it('says how many need you, in words that agree in number', () => {
    expect(todayHeadline({ ...base, down: 1 }).title).toBe('One needs you')
    expect(todayHeadline({ ...base, down: 1, waiting: 1 }).title).toBe(
      'Two need you',
    )
    expect(todayHeadline({ ...base, down: 4, waiting: 5 }).title).toBe(
      'Nine need you',
    )
    expect(todayHeadline({ ...base, waiting: 12 }).title).toBe('12 need you')
  })

  it('marks the word the headline turns on', () => {
    expect(todayHeadline({ ...base, down: 1, waiting: 1 }).accent).toBe('Two')
    expect(todayHeadline(base).accent).toBe('calm')
    // The accent is always a piece of the title, so the view can split on it.
    for (const h of [
      todayHeadline({ ...base, waiting: 12 }),
      todayHeadline({ ...base, down: 3 }),
      todayHeadline(base),
    ]) {
      expect(h.title).toContain(h.accent!)
    }
  })

  it('says what is wrong in a sentence', () => {
    expect(todayHeadline({ ...base, down: 1 }).subtitle).toBe(
      'One system is down.',
    )
    expect(todayHeadline({ ...base, waiting: 1 }).subtitle).toBe(
      'One request is waiting.',
    )
    expect(todayHeadline({ ...base, down: 2, waiting: 3 }).subtitle).toBe(
      'Two systems are down and three requests are waiting.',
    )
    expect(todayHeadline({ ...base, waiting: 12 }).subtitle).toBe(
      '12 requests are waiting.',
    )
  })

  it('adds what came back on its own', () => {
    expect(
      todayHeadline({ ...base, down: 1, handled: 3 }).subtitle,
    ).toBe('One system is down. Three more came back on their own today.')
    expect(
      todayHeadline({ ...base, down: 1, handled: 1 }).subtitle,
    ).toBe('One system is down. One more came back on its own today.')
  })

  it('does not count work in progress as needing you', () => {
    const h = todayHeadline({ ...base, inProgress: 5 })
    expect(h.tone).toBe('calm')
    expect(h.title).toBe('All calm')
  })

  it('does not say calm while a failed check is unconfirmed', () => {
    const one = todayHeadline({ ...base, watching: ['Mail'] })
    expect(one.tone).toBe('watching')
    expect(one.title).toBe('Nothing needs you yet')
    expect(one.subtitle).toBe(
      'Mail failed its last check. Talvext is checking again.',
    )
    expect(todayHeadline({ ...base, watching: ['Mail', 'Wiki'] }).subtitle).toBe(
      'Mail and Wiki failed their last check. Talvext is checking again.',
    )
  })

  it('says calm only when nothing is down and nobody is waiting', () => {
    expect(todayHeadline(base)).toEqual({
      tone: 'calm',
      title: 'All calm',
      accent: 'calm',
      subtitle: 'Nothing is down and nobody is waiting.',
    })
    expect(todayHeadline({ ...base, handled: 3 }).subtitle).toBe(
      'Nothing is down and nobody is waiting. Three came back on their own today.',
    )
    expect(todayHeadline({ ...base, handled: 1 }).subtitle).toBe(
      'Nothing is down and nobody is waiting. One came back on its own today.',
    )
  })

  it('does not call it calm when nothing is being watched', () => {
    const h = todayHeadline({ ...base, monitors: 0 })
    expect(h.title).toBe('Nothing to watch yet')
    expect(h.title).not.toBe('All calm')
    expect(h.tone).toBe('unknown')
    expect(h.subtitle).toBe('Nobody is waiting. Add a monitor to get started.')
    // A waiting ticket still comes first, monitors or not.
    expect(todayHeadline({ ...base, monitors: 0, waiting: 1 }).title).toBe(
      'One needs you',
    )
  })

  it('does not state an exact count it cannot know', () => {
    const h = todayHeadline({ ...base, handled: 25, handledCapped: true })
    expect(h.subtitle).toBe(
      'Nothing is down and nobody is waiting. At least 25 came back on their own today.',
    )
    expect(
      todayHeadline({ ...base, down: 1, handled: 25, handledCapped: true }).subtitle,
    ).toBe('One system is down. At least 25 more came back on their own today.')
  })

  it('writes no hyphens into copy', () => {
    const all = [
      todayHeadline(base),
      todayHeadline({ ...base, sweepStale: true }),
      todayHeadline({ ...base, down: 2, waiting: 1, inProgress: 1, handled: 1 }),
      todayHeadline({ ...base, watching: ['Mail'] }),
      todayHeadline({ ...base, monitors: 0 }),
    ]
    expect(`${watchingDetail(true)} ${watchingDetail(false)}`).not.toContain('-')
    for (const h of all) {
      expect(`${h.title} ${h.subtitle}`).not.toContain('-')
    }
  })
})

describe('the sentences on each card', () => {
  const nowMs = Date.parse('2026-12-24T19:16:00Z')

  it('writes a span of time in words', () => {
    expect(spanWords(20_000)).toBe('under a minute')
    expect(spanWords(60_000)).toBe('1 minute')
    expect(spanWords(14 * 60_000)).toBe('14 minutes')
    expect(spanWords(60 * 60_000)).toBe('1 hour')
    expect(spanWords(20 * 3_600_000)).toBe('20 hours')
    expect(spanWords(49 * 3_600_000)).toBe('2 days')
  })

  it('says how long a system has been down and what came with it', () => {
    expect(
      incidentSentence(
        { since: '2026-12-24T19:02:00Z', linkedTickets: 0, reopenCount: 0 },
        nowMs,
      ),
    ).toBe('It has been down for 14 minutes.')
    expect(
      incidentSentence(
        { since: '2026-12-24T19:02:00Z', linkedTickets: 1, reopenCount: 1 },
        nowMs,
      ),
    ).toBe(
      'It has been down for 14 minutes. One ticket was raised for it. It came back and went down again once.',
    )
    expect(
      incidentSentence(
        { since: '2026-12-23T19:16:00Z', linkedTickets: 3, reopenCount: 4 },
        nowMs,
      ),
    ).toBe(
      'It has been down for 1 day. Three tickets were raised for it. It came back and went down again 4 times.',
    )
  })

  it('says where a request came from and when', () => {
    const tz = 'America/New_York'
    expect(ticketOrigin('Manual', '2026-12-22T15:00:00Z', nowMs, tz)).toBe(
      'Asked on Dec 22.',
    )
    expect(ticketOrigin('From chat', '2026-12-24T14:30:00Z', nowMs, tz)).toBe(
      'Asked in chat at 9:30 AM.',
    )
    expect(ticketOrigin('From incident', '2026-12-22T15:00:00Z', nowMs, tz)).toBe(
      'Raised from an outage on Dec 22.',
    )
  })

  it('names who asked when it knows', () => {
    const tz = 'America/New_York'
    expect(
      ticketOrigin('Manual', '2026-12-22T15:00:00Z', nowMs, tz, 'Dana Reyes'),
    ).toBe('Dana Reyes asked on Dec 22.')
    expect(
      ticketOrigin('From chat', '2026-12-24T14:30:00Z', nowMs, tz, 'Dana Reyes'),
    ).toBe('Dana Reyes asked in chat at 9:30 AM.')
    // A ticket raised from an outage is about the outage, not the person.
    expect(
      ticketOrigin('From incident', '2026-12-22T15:00:00Z', nowMs, tz, 'Dana Reyes'),
    ).toBe('Raised from an outage on Dec 22.')
  })

  it('says how a recovery went', () => {
    expect(handledSentence(30_000)).toBe('Came back within a minute.')
    expect(handledSentence(6 * 60_000)).toBe('Came back after 6 minutes.')
  })

  it('writes no hyphens', () => {
    const all = [
      spanWords(20_000),
      incidentSentence(
        { since: '2026-12-24T19:02:00Z', linkedTickets: 2, reopenCount: 2 },
        nowMs,
      ),
      ticketOrigin('From chat', '2026-12-24T14:30:00Z', nowMs, 'UTC'),
      handledSentence(30_000),
    ]
    for (const t of all) expect(t).not.toContain('-')
  })
})

describe('clockLabel', () => {
  it('shows the time of day on the organization clock', () => {
    expect(clockLabel('2026-12-24T13:56:00Z', 'America/New_York')).toBe('8:56 AM')
    expect(clockLabel('2026-12-24T13:56:00Z', 'UTC')).toBe('1:56 PM')
  })
})

describe('dayOrClockLabel', () => {
  const nowMs = Date.parse('2026-12-24T17:00:00Z')

  it('gives the time for today and the date for any other day', () => {
    expect(
      dayOrClockLabel('2026-12-24T14:02:00Z', nowMs, 'America/New_York'),
    ).toBe('9:02 AM')
    expect(
      dayOrClockLabel('2026-12-22T15:00:00Z', nowMs, 'America/New_York'),
    ).toBe('Dec 22')
  })

  it('decides "today" on the organization clock', () => {
    // 04:50 UTC on Dec 24 is still Dec 23 in New York.
    expect(
      dayOrClockLabel('2026-12-24T04:50:00Z', nowMs, 'America/New_York'),
    ).toBe('Dec 23')
  })
})

describe('checkedLabel', () => {
  it('says how fresh the last check is', () => {
    expect(checkedLabel({ state: 'fresh', ageSeconds: 20 })).toBe(
      'Checked just now.',
    )
    expect(checkedLabel({ state: 'fresh', ageSeconds: 60 })).toBe(
      'Checked 1 minute ago.',
    )
    expect(checkedLabel({ state: 'fresh', ageSeconds: 290 })).toBe(
      'Checked 4 minutes ago.',
    )
  })

  it('claims nothing when monitoring is stale or has never run', () => {
    expect(checkedLabel({ state: 'stale', ageSeconds: 4000 })).toBeNull()
    expect(checkedLabel({ state: 'never' })).toBeNull()
  })
})

describe('splitNeedsYou', () => {
  const items = Array.from({ length: 7 }, (_, i) => ({
    kind: 'ticket' as const,
    id: `t${i}`,
    title: `Ticket ${i}`,
    since: '2026-12-22T15:00:00Z',
    source: 'Manual',
    description: '',
    submittedBy: 'user_dana',
  }))

  it('gives every item a pane while they fit', () => {
    const { featured, rest } = splitNeedsYou(items.slice(0, 4))
    expect(featured).toHaveLength(4)
    expect(rest).toHaveLength(0)
  })

  it('keeps the first four as panes and lists the rest, in order', () => {
    const { featured, rest } = splitNeedsYou(items)
    expect(featured.map((i) => i.id)).toEqual(['t0', 't1', 't2', 't3'])
    expect(rest.map((i) => i.id)).toEqual(['t4', 't5', 't6'])
  })

  it('never leaves one item alone in the list', () => {
    // Five would be four panes and a list of one; a fifth pane reads better.
    const { featured, rest } = splitNeedsYou(items.slice(0, 5))
    expect(featured).toHaveLength(5)
    expect(rest).toHaveLength(0)
  })
})

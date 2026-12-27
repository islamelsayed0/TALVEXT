import { existsSync, readFileSync } from 'node:fs'

import { describe, expect, it } from 'vitest'

import {
  attentionEmpty,
  attentionRows,
  attentionTabs,
  buildAttention,
  buildStrip,
  checkMarks,
  checkedLabel,
  checksWords,
  clockLabel,
  cloudOverview,
  dayOrClockLabel,
  filterAttention,
  greeting,
  latencyPath,
  lowStock,
  moreLowSentence,
  moreSystemsSentence,
  outageNote,
  parseShow,
  partOfDay,
  recoveredToday,
  sinceLabel,
  spanWords,
  statusSentence,
  STRIP_SLOTS,
  systemsOverview,
  unconfirmedDown,
  type CloudAccount,
  type SystemStatus,
} from '../src/app/dashboard/_home/lib'

// The dashboard home says whether anything is wrong, counts what there is,
// and lists what needs a person. Its logic is pure, so every word and number
// on the page is a deterministic function of rows the page already fetched,
// and these tests can pin the cases where a careless answer would be a false
// one.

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

describe('buildAttention', () => {
  it('lists open incidents first, newest outage first', () => {
    const items = buildAttention({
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
    const items = buildAttention({
      openIncidents: [],
      tickets: [
        ticket({ id: 'recent', created_at: '2026-12-24T10:00:00Z' }),
        ticket({ id: 'oldest', created_at: '2026-12-20T10:00:00Z' }),
      ],
    })
    expect(items.map((i) => i.id)).toEqual(['oldest', 'recent'])
  })

  it('leaves out tickets that are in progress, resolved or canceled', () => {
    const items = buildAttention({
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
    const items = buildAttention({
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
    const items = buildAttention({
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
    const [row] = buildAttention({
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

describe('recoveredToday', () => {
  // 17:00 UTC on Dec 24 is noon in New York.
  const nowMs = Date.parse('2026-12-24T17:00:00Z')
  const timeZone = 'America/New_York'
  const resolved = (resolved_at: string | null) => ({ resolved_at })

  it('counts the outages that ended today', () => {
    expect(
      recoveredToday({
        resolvedIncidents: [
          resolved('2026-12-24T13:06:00Z'),
          resolved('2026-12-24T15:30:00Z'),
          resolved('2026-12-23T15:30:00Z'),
          resolved(null),
        ],
        nowMs,
        timeZone,
        fetchLimit: 25,
      }),
    ).toEqual({ count: 2, capped: false })
  })

  it('reads "today" on the organization clock, not the UTC one', () => {
    // 04:50 UTC on Dec 24 is 11:50 PM on Dec 23 in New York: already today in
    // UTC, still yesterday for the people who work there.
    expect(
      recoveredToday({
        resolvedIncidents: [
          resolved('2026-12-24T04:50:00Z'),
          resolved('2026-12-24T05:05:00Z'),
        ],
        nowMs,
        timeZone,
        fetchLimit: 25,
      }).count,
    ).toBe(1)
  })

  it('says the count is capped when every fetched row is from today', () => {
    const rows = Array.from({ length: 3 }, (_, n) =>
      resolved(`2026-12-24T14:0${n}:00Z`),
    )
    expect(
      recoveredToday({ resolvedIncidents: rows, nowMs, timeZone, fetchLimit: 3 }),
    ).toEqual({ count: 3, capped: true })
    // A full page that reaches back before today is a complete answer.
    const mixed = [...rows.slice(0, 2), resolved('2026-12-20T14:00:00Z')]
    expect(
      recoveredToday({ resolvedIncidents: mixed, nowMs, timeZone, fetchLimit: 3 }),
    ).toEqual({ count: 2, capped: false })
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

describe('statusSentence', () => {
  const base = {
    down: 0,
    waiting: 0,
    recovered: 0,
    recoveredCapped: false,
    watching: [] as string[],
    systems: { up: 4, down: 0, pending: 0, paused: 0 },
    sweepStale: false,
  }
  const NONE = { up: 0, down: 0, pending: 0, paused: 0 }
  const CALM = 'Nothing is down and nobody is waiting.'

  /**
   * The regression guard the first Overview carried, and Today after it.
   * When the sweep stops, every monitor keeps its last known status, so a
   * sentence computed from that data would say all is well while nothing is
   * being checked.
   */
  it('never says nothing is down when monitoring has not run recently', () => {
    const s = statusSentence({ ...base, sweepStale: true })
    expect(s).toContain('stale')
    expect(s).not.toContain('Nothing is down')
    expect(s).not.toBe(CALM)
  })

  it('names nothing and promises nothing when stale', () => {
    const s = statusSentence({
      ...base,
      down: 1,
      watching: ['Mail'],
      sweepStale: true,
    })
    expect(s).not.toContain('Mail')
    expect(s).not.toContain('checking again')
    expect(s).not.toContain('is down')
  })

  it('puts staleness ahead of everything else', () => {
    expect(statusSentence({ ...base, down: 2, waiting: 1, sweepStale: true })).toBe(
      statusSentence({ ...base, sweepStale: true }),
    )
  })

  it('says what is wrong, in words that agree in number', () => {
    expect(statusSentence({ ...base, down: 1 })).toBe('One system is down.')
    expect(statusSentence({ ...base, waiting: 1 })).toBe(
      'One request is waiting.',
    )
    expect(statusSentence({ ...base, down: 2, waiting: 3 })).toBe(
      'Two systems are down and three requests are waiting.',
    )
    expect(statusSentence({ ...base, waiting: 12 })).toBe(
      '12 requests are waiting.',
    )
  })

  it('adds what came back on its own', () => {
    expect(statusSentence({ ...base, down: 1, recovered: 3 })).toBe(
      'One system is down. Three more came back on their own today.',
    )
    expect(statusSentence({ ...base, down: 1, recovered: 1 })).toBe(
      'One system is down. One more came back on its own today.',
    )
  })

  it('does not say nothing is down while a failed check is unconfirmed', () => {
    expect(statusSentence({ ...base, watching: ['Mail'] })).toBe(
      'Mail failed its last check. Talvext is checking again.',
    )
    expect(statusSentence({ ...base, watching: ['Mail', 'Wiki'] })).toBe(
      'Mail and Wiki failed their last check. Talvext is checking again.',
    )
  })

  it('says all is well only when nothing is down and nobody is waiting', () => {
    expect(statusSentence(base)).toBe(CALM)
    expect(statusSentence({ ...base, recovered: 3 })).toBe(
      `${CALM} Three came back on their own today.`,
    )
    expect(statusSentence({ ...base, recovered: 1 })).toBe(
      `${CALM} One came back on its own today.`,
    )
  })

  it('does not vouch for systems when none are being watched', () => {
    const s = statusSentence({ ...base, systems: NONE })
    expect(s).toBe('Nobody is waiting. No systems are being watched yet.')
    expect(s).not.toContain('Nothing is down')
    // A waiting ticket still comes first, systems or not.
    expect(statusSentence({ ...base, systems: NONE, waiting: 1 })).toBe(
      'One request is waiting.',
    )
  })

  it('does not vouch for a system that has never been checked', () => {
    expect(statusSentence({ ...base, systems: { ...NONE, pending: 1 } })).toBe(
      'Nobody is waiting. Your one system has not been checked yet.',
    )
    expect(statusSentence({ ...base, systems: { ...NONE, pending: 3 } })).toBe(
      'Nobody is waiting. None of your three systems have been checked yet.',
    )
    expect(statusSentence({ ...base, systems: { ...NONE, up: 8, pending: 1 } })).toBe(
      'Nobody is waiting. Eight systems are up and one has not been checked yet.',
    )
    expect(statusSentence({ ...base, systems: { ...NONE, up: 12, pending: 1 } })).toBe(
      'Nobody is waiting. 12 systems are up and one has not been checked yet.',
    )
  })

  it('does not vouch for a system that is paused', () => {
    expect(statusSentence({ ...base, systems: { ...NONE, paused: 1 } })).toBe(
      'Nobody is waiting. Your one system is paused, so it is not being checked.',
    )
    expect(statusSentence({ ...base, systems: { ...NONE, up: 7, paused: 2 } })).toBe(
      'Nobody is waiting. Seven systems are up. Two are paused.',
    )
    expect(
      statusSentence({
        ...base,
        systems: { ...NONE, up: 3, paused: 1 },
        recovered: 1,
      }),
    ).toBe(
      'Nobody is waiting. Three systems are up. One is paused. One came back on its own today.',
    )
  })

  it('says nothing is down only when every system answered its last check', () => {
    const some = [0, 1, 4]
    for (const up of some) {
      for (const pending of some) {
        for (const paused of some) {
          const s = statusSentence({ ...base, systems: { up, down: 0, pending, paused } })
          const where = JSON.stringify({ up, pending, paused })
          const allUp = up > 0 && pending + paused === 0
          expect(s.includes('Nothing is down'), where).toBe(allUp)
          expect(s, where).not.toContain('-')
        }
      }
    }
  })

  it('does not state an exact count it cannot know', () => {
    expect(
      statusSentence({ ...base, recovered: 25, recoveredCapped: true }),
    ).toBe(`${CALM} At least 25 came back on their own today.`)
    expect(
      statusSentence({ ...base, down: 1, recovered: 25, recoveredCapped: true }),
    ).toBe('One system is down. At least 25 more came back on their own today.')
  })

  it('writes no hyphens into copy', () => {
    for (const s of [
      statusSentence(base),
      statusSentence({ ...base, sweepStale: true }),
      statusSentence({ ...base, down: 2, waiting: 1, recovered: 1 }),
      statusSentence({ ...base, watching: ['Mail'] }),
      statusSentence({ ...base, systems: NONE }),
    ]) {
      expect(s).not.toContain('-')
    }
  })
})

describe('greeting', () => {
  it('picks the part of day by hour', () => {
    expect(partOfDay(0)).toBe('morning')
    expect(partOfDay(11)).toBe('morning')
    expect(partOfDay(12)).toBe('afternoon')
    expect(partOfDay(17)).toBe('afternoon')
    expect(partOfDay(18)).toBe('evening')
    expect(partOfDay(23)).toBe('evening')
  })

  it('addresses the person by name', () => {
    const nowMs = Date.parse('2026-12-24T19:16:00Z')
    expect(greeting(nowMs, 'America/New_York', 'Dana')).toBe(
      'Good afternoon, Dana',
    )
  })

  it('reads the hour on the organization clock, not the server one', () => {
    // 01:30 UTC on Dec 25 is 8:30 PM on Dec 24 in New York and 10:30 AM on
    // Dec 25 in Tokyo. The server's own clock would call both a morning.
    const nowMs = Date.parse('2026-12-25T01:30:00Z')
    expect(greeting(nowMs, 'America/New_York', 'Dana')).toBe('Good evening, Dana')
    expect(greeting(nowMs, 'Asia/Tokyo', 'Dana')).toBe('Good morning, Dana')
  })

  it('greets nobody in particular without a first name', () => {
    const nowMs = Date.parse('2026-12-24T19:16:00Z')
    expect(greeting(nowMs, 'America/New_York', null)).toBe('Good afternoon')
    expect(greeting(nowMs, 'America/New_York', '  ')).toBe('Good afternoon')
  })
})

describe('the words in each row', () => {
  const nowMs = Date.parse('2026-12-24T19:16:00Z')
  const tz = 'America/New_York'

  it('writes a span of time in words', () => {
    expect(spanWords(20_000)).toBe('under a minute')
    expect(spanWords(60_000)).toBe('1 minute')
    expect(spanWords(14 * 60_000)).toBe('14 minutes')
    expect(spanWords(60 * 60_000)).toBe('1 hour')
    expect(spanWords(20 * 3_600_000)).toBe('20 hours')
    expect(spanWords(49 * 3_600_000)).toBe('2 days')
  })

  it('says what came with an outage, or nothing', () => {
    expect(outageNote({ linkedTickets: 0, reopenCount: 0 })).toBeNull()
    expect(outageNote({ linkedTickets: 1, reopenCount: 0 })).toBe(
      'One ticket was raised for it.',
    )
    expect(outageNote({ linkedTickets: 1, reopenCount: 1 })).toBe(
      'One ticket was raised for it. It came back and went down again once.',
    )
    expect(outageNote({ linkedTickets: 3, reopenCount: 4 })).toBe(
      'Three tickets were raised for it. It came back and went down again 4 times.',
    )
    expect(outageNote({ linkedTickets: 0, reopenCount: 2 })).toBe(
      'It came back and went down again twice.',
    )
  })

  it('says when an outage began and how long that has been', () => {
    expect(
      sinceLabel({ kind: 'incident', since: '2026-12-24T19:02:00Z' }, nowMs, tz),
    ).toBe('2:02 PM, 14 minutes')
    expect(
      sinceLabel({ kind: 'incident', since: '2026-12-23T22:40:00Z' }, nowMs, tz),
    ).toBe('Dec 23, 20 hours')
  })

  it('says when a request was made: today with the time, else the date', () => {
    expect(
      sinceLabel({ kind: 'ticket', since: '2026-12-24T14:30:00Z' }, nowMs, tz),
    ).toBe('Today, 9:30 AM')
    expect(
      sinceLabel({ kind: 'ticket', since: '2026-12-22T15:00:00Z' }, nowMs, tz),
    ).toBe('Dec 22')
  })

  it('writes no hyphens', () => {
    for (const t of [
      spanWords(20_000),
      outageNote({ linkedTickets: 2, reopenCount: 2 }) ?? '',
      sinceLabel({ kind: 'incident', since: '2026-12-24T19:02:00Z' }, nowMs, tz),
      sinceLabel({ kind: 'ticket', since: '2026-12-24T14:30:00Z' }, nowMs, tz),
    ]) {
      expect(t).not.toContain('-')
    }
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

describe('the list of what needs attention', () => {
  const nowMs = Date.parse('2026-12-24T19:16:00Z')
  const timeZone = 'America/New_York'
  const items = buildAttention({
    openIncidents: [
      incident({ id: 'i1', opened_at: '2026-12-24T19:02:00Z', reopenCount: 1 }),
      incident({
        id: 'i2',
        monitorName: 'Front desk printer server',
        opened_at: '2026-12-23T22:40:00Z',
      }),
    ],
    tickets: [
      ticket({ id: 't0', title: 'Booking site is not loading', incident_id: 'i1' }),
      ticket({ id: 't1', description: '  ' }),
      ticket({
        id: 't2',
        title: 'Reception laptop cannot print',
        description: 'Patients are waiting on their forms.',
        submitted_by: 'user_priya',
        created_at: '2026-12-24T14:30:00Z',
      }),
      ticket({ id: 't3', status: 'in_progress' }),
    ],
  })

  it('reads the tab from the address, and anything else as all', () => {
    expect(parseShow('systems')).toBe('systems')
    expect(parseShow('requests')).toBe('requests')
    expect(parseShow(undefined)).toBe('all')
    expect(parseShow('')).toBe('all')
    expect(parseShow('SYSTEMS')).toBe('all')
    expect(parseShow('drop table')).toBe('all')
    expect(parseShow(['systems', 'requests'])).toBe('all')
  })

  it('narrows the rows to the tab', () => {
    expect(filterAttention(items, 'all').map((i) => i.id)).toEqual([
      'i1',
      'i2',
      't1',
      't2',
    ])
    expect(filterAttention(items, 'systems').map((i) => i.id)).toEqual(['i1', 'i2'])
    expect(filterAttention(items, 'requests').map((i) => i.id)).toEqual([
      't1',
      't2',
    ])
  })

  it('counts every tab from the whole list, whichever one is open', () => {
    for (const show of ['all', 'systems', 'requests'] as const) {
      const tabs = attentionTabs(items, show)
      expect(tabs.map((t) => [t.label, t.count])).toEqual([
        ['All', 4],
        ['Systems', 2],
        ['Requests', 2],
      ])
      expect(tabs.filter((t) => t.current).map((t) => t.key)).toEqual([show])
    }
  })

  it('links each tab with a search parameter, and all with none', () => {
    expect(attentionTabs(items, 'all').map((t) => t.href)).toEqual([
      '/dashboard',
      '/dashboard?show=systems',
      '/dashboard?show=requests',
    ])
  })

  it('still shows the tabs, at zero, when nothing needs attention', () => {
    expect(attentionTabs([], 'all').map((t) => t.count)).toEqual([0, 0, 0])
  })

  it('turns each item into the words and the link of its row', () => {
    const rows = attentionRows(items, {
      names: new Map([['user_priya', 'Priya Shah']]),
      nowMs,
      timeZone,
    })
    expect(rows).toEqual([
      {
        key: 'incident-i1',
        href: '/dashboard/incidents/i1',
        tone: 'down',
        status: 'Down',
        title: 'Booking site',
        note: 'One ticket was raised for it. It came back and went down again once.',
        type: 'System',
        from: 'Automatic check',
        since: '2:02 PM, 14 minutes',
        sinceIso: '2026-12-24T19:02:00Z',
      },
      {
        key: 'incident-i2',
        href: '/dashboard/incidents/i2',
        tone: 'down',
        status: 'Down',
        title: 'Front desk printer server',
        note: null,
        type: 'System',
        from: 'Automatic check',
        since: 'Dec 23, 20 hours',
        sinceIso: '2026-12-23T22:40:00Z',
      },
      {
        key: 'ticket-t1',
        href: '/dashboard/tickets/t1',
        tone: 'pending',
        status: 'Waiting',
        title: 'New mouse for Dana',
        // A description of only spaces is no description.
        note: null,
        type: 'Request',
        // No name could be found for this person.
        from: 'A member',
        since: 'Dec 22',
        sinceIso: '2026-12-22T15:00:00Z',
      },
      {
        key: 'ticket-t2',
        href: '/dashboard/tickets/t2',
        tone: 'pending',
        status: 'Waiting',
        title: 'Reception laptop cannot print',
        note: 'Patients are waiting on their forms.',
        type: 'Request',
        from: 'Priya Shah',
        since: 'Today, 9:30 AM',
        sinceIso: '2026-12-24T14:30:00Z',
      },
    ])
  })

  it('says every state in a word, never by color alone', () => {
    const rows = attentionRows(items, { names: new Map(), nowMs, timeZone })
    for (const row of rows) {
      expect(row.status.length).toBeGreaterThan(0)
      expect(row.tone).toBe(row.status === 'Down' ? 'down' : 'pending')
    }
  })

  it('says in plain words that a list is empty', () => {
    expect(attentionEmpty('all', false)).toBe(
      'Nothing needs your attention right now.',
    )
    // The list holds open outages, so that is what its empty line speaks
    // for. "No systems are down" would vouch for a system nobody has checked.
    expect(attentionEmpty('systems', false)).toBe('No outages are open.')
    expect(attentionEmpty('requests', false)).toBe('No requests are waiting.')
  })

  it('does not call an empty list good news when monitoring has stopped', () => {
    for (const show of ['all', 'systems'] as const) {
      const text = attentionEmpty(show, true)
      expect(text).toContain('monitoring has not run recently')
      expect(text).not.toContain('No systems are down')
      expect(text).not.toContain('No outages are open')
      expect(text).not.toContain('Nothing needs your attention')
    }
    // Requests do not come from monitoring.
    expect(attentionEmpty('requests', true)).toBe('No requests are waiting.')
  })
})

describe('running low', () => {
  const item = (id: string, quantity: number, min_stock: number) => ({
    id,
    name: `Item ${id}`,
    quantity,
    min_stock,
  })

  it('lists the items at or below their minimum, in the order given', () => {
    expect(
      lowStock([item('a', 1, 2), item('b', 4, 4), item('c', 9, 3), item('d', 0, 0)]),
    ).toEqual({
      rows: [
        { id: 'a', name: 'Item a', left: 1, minimum: 2 },
        { id: 'b', name: 'Item b', left: 4, minimum: 4 },
        { id: 'd', name: 'Item d', left: 0, minimum: 0 },
      ],
      more: 0,
      low: 3,
      total: 4,
    })
  })

  it('shows the first few and counts the rest', () => {
    const many = Array.from({ length: 8 }, (_, n) => item(`i${n}`, 0, 1))
    const stock = lowStock(many)
    expect(stock.rows.map((r) => r.id)).toEqual(['i0', 'i1', 'i2', 'i3', 'i4'])
    expect(stock.more).toBe(3)
    expect(stock.low).toBe(8)
    expect(moreLowSentence(stock.more)).toBe('Three more items are running low.')
    expect(moreLowSentence(1)).toBe('One more item is running low.')
    expect(moreLowSentence(0)).toBeNull()
  })

  it('is empty for an organization with no inventory', () => {
    expect(lowStock([])).toEqual({ rows: [], more: 0, low: 0, total: 0 })
  })
})

describe('the recent checks strip', () => {
  const run = (...statuses: string[]) => statuses.map((status) => ({ status }))

  it('gives each outcome its own kind of mark, so shape carries it', () => {
    expect(checkMarks(run('up', 'down', 'timeout'), false)).toEqual([
      'up',
      'down',
      'unknown',
    ])
  })

  it('draws every mark of a paused system as paused', () => {
    expect(checkMarks(run('up', 'down'), true)).toEqual(['paused', 'paused'])
  })

  it('keeps only the newest checks the strip has room for', () => {
    const long = [...run('down'), ...Array.from({ length: STRIP_SLOTS }, () => ({ status: 'up' }))]
    const marks = checkMarks(long, false)
    expect(marks).toHaveLength(STRIP_SLOTS)
    expect(marks).not.toContain('down')
    // The words count the same checks the marks show.
    expect(checksWords(long, false)).toBe(`All ${STRIP_SLOTS} recent checks answered.`)
  })

  it('says the strip in words built from the same checks', () => {
    const up = (n: number) => Array.from({ length: n }, () => ({ status: 'up' }))
    expect(checksWords(up(40), false)).toBe('All 40 recent checks answered.')
    expect(checksWords([...up(19), ...run('down', 'down'), ...up(19)], false)).toBe(
      '38 of 40 recent checks answered.',
    )
    expect(checksWords([...up(38), ...run('down', 'down')], false)).toBe(
      '38 of 40 recent checks answered. The latest one failed.',
    )
    expect(checksWords(run('down', 'down', 'down'), false)).toBe(
      'None of the 3 recent checks answered.',
    )
    expect(checksWords(run('up'), false)).toBe('The one recent check answered.')
    expect(checksWords(run('down'), false)).toBe('The one recent check failed.')
  })

  it('never counts a check with an unknown outcome as answered', () => {
    expect(checksWords(run('up', 'timeout'), false)).toBe(
      '1 of 2 recent checks answered. The latest one failed.',
    )
  })

  it('says so when there is nothing to count', () => {
    expect(checksWords([], false)).toBe('No checks yet.')
    expect(checksWords(run('up', 'up'), true)).toBe(
      'Paused, so it is not being checked.',
    )
  })

  it('draws no response time line below two timed checks', () => {
    expect(latencyPath([])).toBeNull()
    expect(latencyPath([120])).toBeNull()
    expect(latencyPath([120, null, null])).toBeNull()
  })

  it('puts each response time under its own mark, starting at the left edge', () => {
    // Two checks sit in the first two of the forty slots, where their marks
    // are: x is 0 + 1.5 and 5 + 1.5. A short history starts where the column
    // starts and leaves its room on the right, not a gap on the left. The
    // slower one is drawn higher, which is a smaller y.
    expect(latencyPath([100, 300])).toBe('M1.5,10.0 L6.5,2.0')
    // A full history still ends against the right edge.
    const full = latencyPath(Array.from({ length: STRIP_SLOTS }, (_, i) => 100 + i))
    expect(full).toMatch(/^M1\.5,/)
    expect(full).toMatch(/ L196\.5,2\.0$/)
  })

  it('breaks the line where a check has no time, and keeps a lone point', () => {
    const path = latencyPath([100, 200, null, 300])
    expect(path).not.toBeNull()
    // Two pen strokes: the pair before the failed check, and a dash after it.
    expect(path!.match(/M/g)).toHaveLength(2)
    expect(path).toMatch(/M15\.5,2\.0 L17\.5,2\.0$/)
  })

  it('draws a flat history through the middle', () => {
    expect(latencyPath([150, 150])).toBe('M1.5,6.0 L6.5,6.0')
  })
})

describe('the systems on the dashboard', () => {
  const system = (
    id: string,
    status: SystemStatus,
    over: Partial<{
      uptimePercent30d: number | null
      recentChecks: Array<{ status: string; responseMs: number | null }>
    }> = {},
  ) => ({
    id,
    name: `System ${id}`,
    status,
    uptimePercent30d: 99.95,
    recentChecks: [
      { status: 'up', responseMs: 120 },
      { status: 'up', responseMs: 140 },
    ],
    ...over,
  })

  it('is absent for an organization that watches nothing', () => {
    expect(systemsOverview([])).toBeNull()
  })

  it('lists the ones that are down first, and keeps the given order inside a state', () => {
    const overview = systemsOverview([
      system('a', 'up'),
      system('b', 'paused'),
      system('c', 'down'),
      system('d', 'pending'),
      system('e', 'down'),
      system('f', 'up'),
    ])
    expect(overview!.rows.map((r) => r.id)).toEqual(['c', 'e', 'd', 'a', 'f'])
    expect(overview!.more).toBe(1)
  })

  it('turns a system into the words, the marks and the link of its row', () => {
    const [row] = systemsOverview([
      system('a', 'down', {
        uptimePercent30d: 97.5,
        recentChecks: [
          { status: 'up', responseMs: 120 },
          { status: 'down', responseMs: null },
        ],
      }),
    ])!.rows
    expect(row).toEqual({
      id: 'a',
      href: '/dashboard/monitors/a',
      name: 'System a',
      status: 'down',
      word: 'Down',
      marks: ['up', 'down'],
      checks: '1 of 2 recent checks answered. The latest one failed.',
      latency: [120, null],
      uptime: '97.50%',
    })
  })

  it('says every state in a word, never by color alone', () => {
    const rows = systemsOverview(
      (['up', 'down', 'pending', 'paused'] as const).map((s) => system(s, s)),
    )!.rows
    expect(rows.map((r) => r.word).sort()).toEqual(['Down', 'Paused', 'Pending', 'Up'])
  })

  it('draws no response time line for a paused system, and invents no uptime', () => {
    const [row] = systemsOverview([
      system('a', 'paused', { uptimePercent30d: null }),
    ])!.rows
    expect(row.marks).toEqual(['paused', 'paused'])
    expect(row.latency).toEqual([])
    expect(row.uptime).toBe('Nothing yet')
  })

  it('says how many systems the table leaves out', () => {
    const nine = Array.from({ length: 9 }, (_, n) => system(`s${n}`, 'up'))
    const overview = systemsOverview(nine)!
    expect(overview.rows).toHaveLength(5)
    expect(moreSystemsSentence(overview.more)).toBe(
      'Four more systems are not shown here.',
    )
    expect(moreSystemsSentence(1)).toBe('One more system is not shown here.')
    expect(moreSystemsSentence(0)).toBeNull()
  })
})

describe('cloud costs this month', () => {
  const timeZone = 'America/New_York'
  const fresh = { kind: 'fresh', at: '2026-12-24T11:00:00Z' } as const
  const account = (over: Partial<CloudAccount> = {}): CloudAccount => ({
    cloud: 'azure',
    id: '11111111-2222-3333-4444-555555551234',
    currency: 'USD',
    monthToDate: 287.4,
    budget: 400,
    pull: fresh,
    ...over,
  })
  const aws = (over: Partial<CloudAccount> = {}): CloudAccount =>
    account({
      cloud: 'aws',
      id: '123456784321',
      monthToDate: 125,
      budget: 200,
      ...over,
    })

  it('is absent with no cloud account connected', () => {
    expect(cloudOverview([], timeZone)).toBeNull()
  })

  it('names one account of each cloud by the cloud, and adds them up', () => {
    expect(cloudOverview([account(), aws()], timeZone)).toEqual({
      rows: [
        {
          key: 'azure-11111111-2222-3333-4444-555555551234',
          name: 'Azure',
          soFar: '$287',
          budget: '$400',
          note: null,
        },
        {
          key: 'aws-123456784321',
          name: 'AWS',
          soFar: '$125',
          budget: '$200',
          note: null,
        },
      ],
      total: { soFar: '$412', budget: '$600' },
      cell: { value: '$412', note: 'of $600' },
    })
  })

  it('shows no total row for a single account', () => {
    const one = cloudOverview([account()], timeZone)!
    expect(one.total).toBeNull()
    expect(one.cell).toEqual({ value: '$287', note: 'of $400' })
  })

  it('tells two accounts of one cloud apart by their last four characters', () => {
    const two = cloudOverview(
      [account(), account({ id: '11111111-2222-3333-4444-555555559876' }), aws()],
      timeZone,
    )!
    expect(two.rows.map((r) => r.name)).toEqual([
      'Azure subscription ending 1234',
      'Azure subscription ending 9876',
      'AWS',
    ])
  })

  it('never shows a month the cloud has not reported as zero', () => {
    const waiting = cloudOverview(
      [account({ monthToDate: null, currency: null, pull: { kind: 'waiting' } })],
      timeZone,
    )!
    expect(waiting.rows[0].soFar).toBe('Nothing yet')
    expect(waiting.rows[0].note).toBe('Waiting for the first numbers.')
    expect(waiting.cell).toEqual({ value: 'Nothing yet', note: '' })
    expect(JSON.stringify(waiting)).not.toContain('$0')
  })

  it('adds up only what has been reported', () => {
    const mixed = cloudOverview([account(), aws({ monthToDate: null })], timeZone)!
    expect(mixed.rows[1].soFar).toBe('Nothing yet')
    expect(mixed.total).toEqual({ soFar: '$287', budget: '$600' })
  })

  it('never adds two currencies together', () => {
    const two = cloudOverview([account(), aws({ currency: 'EUR' })], timeZone)!
    expect(two.total).toBeNull()
    expect(two.cell).toEqual({
      value: '2 accounts',
      note: 'in different currencies',
    })
    expect(two.rows.map((r) => r.soFar)).toEqual(['$287', '€125'])
  })

  it('compares against a budget only when every account has one', () => {
    const none = cloudOverview(
      [account({ budget: null }), aws({ budget: null })],
      timeZone,
    )!
    expect(none.rows.map((r) => r.budget)).toEqual(['Not set', 'Not set'])
    expect(none.total).toEqual({ soFar: '$412', budget: 'Not set' })
    expect(none.cell).toEqual({ value: '$412', note: 'no budget set' })

    const some = cloudOverview([account(), aws({ budget: null })], timeZone)!
    expect(some.total).toEqual({ soFar: '$412', budget: 'Not set for all' })
    expect(some.cell).toEqual({ value: '$412', note: 'budget set for some' })
  })

  it('keeps the cents while an amount is small', () => {
    const small = cloudOverview(
      [account({ monthToDate: 12.5, budget: 49.99 })],
      timeZone,
    )!
    expect(small.rows[0]).toMatchObject({ soFar: '$12.50', budget: '$49.99' })
  })

  it('says since when a cloud has stopped answering', () => {
    const stale = cloudOverview(
      [account({ pull: { kind: 'stale', since: '2026-12-21T11:00:00Z' } })],
      timeZone,
    )!
    expect(stale.rows[0].note).toBe('No answer since Dec 21.')
    const failed = cloudOverview(
      [account({ monthToDate: null, pull: { kind: 'failed-first' } })],
      timeZone,
    )!
    expect(failed.rows[0].note).toBe('Could not be read yet.')
  })
})

describe('the count strip', () => {
  const base = {
    monitors: 9,
    monitorsDown: 2,
    openOutages: 2,
    recovered: { count: 3, capped: false },
    ticketsWaiting: 2,
    ticketsInProgress: 2,
    items: 41,
    itemsLow: 3,
    cloud: null,
  }

  it('has four cells with no cloud account connected', () => {
    expect(buildStrip(base)).toEqual([
      {
        key: 'systems',
        href: '/dashboard/monitors',
        label: 'Systems down',
        value: '2',
        note: 'of 9',
      },
      {
        key: 'outages',
        href: '/dashboard/incidents',
        label: 'Open outages',
        value: '2',
        note: '3 recovered today',
      },
      {
        key: 'tickets',
        href: '/dashboard/tickets',
        label: 'Tickets waiting',
        value: '2',
        note: '2 in progress',
      },
      {
        key: 'inventory',
        href: '/dashboard/inventory',
        label: 'Running low',
        value: '3',
        note: 'of 41 items',
      },
    ])
  })

  it('adds the cloud cell only when a cloud account is connected', () => {
    const cloud = cloudOverview(
      [
        {
          cloud: 'azure',
          id: 'sub-1234',
          currency: 'USD',
          monthToDate: 412,
          budget: 600,
          pull: { kind: 'fresh', at: '2026-12-24T11:00:00Z' },
        },
      ],
      'UTC',
    )
    const cells = buildStrip({ ...base, cloud })
    expect(cells).toHaveLength(5)
    expect(cells[4]).toEqual({
      key: 'cloud',
      href: '/dashboard/costs',
      label: 'Cloud spend this month',
      value: '$412',
      note: 'of $600',
    })
  })

  it('says a recovery count is a floor when the list was cut off', () => {
    const cells = buildStrip({ ...base, recovered: { count: 25, capped: true } })
    expect(cells[1].note).toBe('at least 25 recovered today')
  })

  it('agrees in number for a single item', () => {
    expect(buildStrip({ ...base, items: 1, itemsLow: 0 })[3].note).toBe(
      'of 1 item',
    )
  })

  it('links every cell to a page under the dashboard, with no hyphen in its words', () => {
    for (const cell of buildStrip({ ...base, cloud: cloudOverview([], 'UTC') })) {
      expect(cell.href).toMatch(/^\/dashboard\/[a-z]+$/)
      expect(`${cell.label} ${cell.value} ${cell.note}`).not.toContain('-')
    }
  })
})

describe('what the dashboard does not draw', () => {
  // These read the source: the rules below are about markup, and the page is
  // an async server component with no renderer in this suite.
  const ui = readFileSync('src/app/dashboard/_home/ui.tsx', 'utf8')
  const page = readFileSync('src/app/dashboard/page.tsx', 'utf8')

  it('has no Today screen left behind it', () => {
    expect(existsSync('src/app/dashboard/_today')).toBe(false)
    expect(page).not.toContain('_today')
  })

  it('keeps a space between a count and its note, so a cell reads "2 of 9"', () => {
    // Two spans side by side with nothing between them give the link the
    // name "Systems down 2of 9".
    expect(ui).toMatch(/\{' '\}\s*<span[^>]*>\s*\{cell\.note\}/)
  })

  it('has one h1 and the main landmark the skip link targets', () => {
    expect(ui.match(/<h1\b/g)).toHaveLength(1)
    expect(ui).toContain('id="main-content"')
  })

  it('uses real tables with column headers', () => {
    // What needs attention, the systems, what is running low, cloud costs.
    expect(ui.match(/<table\b/g)).toHaveLength(4)
    expect(ui).not.toMatch(/<th\b(?![^>]*scope="col")/)
    for (const header of [
      'Status',
      'What',
      'Type',
      'From',
      'Since',
      'Name',
      'Recent checks',
      'Up, last 30 days',
    ]) {
      expect(ui, header).toMatch(new RegExp(`>\\s*${header}\\s*</th>`))
    }
  })

  it('leaves out what is not built: search, ticket owners and the board', () => {
    expect(ui).not.toMatch(/type="search"|<input\b/)
    expect(ui).not.toContain('Who has')
    expect(ui).not.toContain('Take it')
  })

  it('shows every status through the shared mark, shape and word together', () => {
    expect(ui).toContain('<StatusText')
    expect(ui).not.toMatch(/bg-status-|rounded-full/)
  })

  it('never removes the focus ring', () => {
    expect(ui).not.toContain('outline-none')
  })

  it('offers a new ticket through the existing create ticket route', () => {
    expect(ui).toContain('href="/dashboard/help/ticket"')
    expect(existsSync('src/app/dashboard/help/ticket/page.tsx')).toBe(true)
  })
})

import { describe, expect, it } from 'vitest'

import {
  joinNames,
  summarizeTickets,
  ticketSource,
} from '../src/app/dashboard/_overview/lib'

// The helpers the dashboard pages share, pure and tested here. The Overview
// page they were written for is now Today (tests/today.test.ts), which carries
// the headline tests, the stale sweep guard included. What is left here is
// what other pages still import.

describe('joinNames', () => {
  it('reads as a sentence', () => {
    expect(joinNames([])).toBe('')
    expect(joinNames(['A'])).toBe('A')
    expect(joinNames(['A', 'B'])).toBe('A and B')
    expect(joinNames(['A', 'B', 'C'])).toBe('A, B and C')
  })
})

describe('ticketSource', () => {
  it('names where a ticket came from', () => {
    expect(ticketSource({ incident_id: 'i1', conversation_id: null })).toBe(
      'From incident',
    )
    expect(ticketSource({ incident_id: null, conversation_id: 'c1' })).toBe(
      'From chat',
    )
    expect(ticketSource({ incident_id: null, conversation_id: null })).toBe(
      'Manual',
    )
  })
})

describe('summarizeTickets', () => {
  const now = Date.parse('2026-07-24T18:00:00Z')
  it('counts by status and resolved-today by UTC day', () => {
    const c = summarizeTickets(
      [
        { status: 'open', resolved_at: null },
        { status: 'open', resolved_at: null },
        { status: 'in_progress', resolved_at: null },
        { status: 'resolved', resolved_at: '2026-07-24T07:00:00Z' }, // today
        { status: 'resolved', resolved_at: '2026-07-23T23:00:00Z' }, // yesterday
        // Canceled replaces the retired closed state (migration 019). It
        // carries no resolved_at, because a withdrawal is not a resolution.
        { status: 'canceled', resolved_at: null },
      ],
      now,
    )
    expect(c).toEqual({ open: 2, inProgress: 1, resolvedToday: 1, canceled: 1 })
  })

  it('counts resolved today on the organization clock when given its time zone', () => {
    // New York, December 26. A ticket is resolved at 6:30 PM and the admin
    // opens Tickets at 8 PM. It is still the 26th there, though UTC crossed
    // midnight in between.
    const evening = Date.parse('2026-12-27T01:00:00Z')
    const tickets = [{ status: 'resolved', resolved_at: '2026-12-26T23:30:00Z' }]
    expect(summarizeTickets(tickets, evening, 'America/New_York').resolvedToday).toBe(1)
    // With no zone the day is UTC, as it always was for the other callers.
    expect(summarizeTickets(tickets, evening).resolvedToday).toBe(0)
    expect(summarizeTickets(tickets, evening, 'UTC').resolvedToday).toBe(0)
  })

  it('does not count last night as today because UTC says so', () => {
    // Resolved at 10 PM on the 25th in New York, which is already the 26th
    // in UTC. Read at 3 PM on the 26th: that was yesterday.
    const afternoon = Date.parse('2026-12-26T20:00:00Z')
    const tickets = [{ status: 'resolved', resolved_at: '2026-12-26T03:00:00Z' }]
    expect(summarizeTickets(tickets, afternoon, 'America/New_York').resolvedToday).toBe(0)
    expect(summarizeTickets(tickets, afternoon).resolvedToday).toBe(1)
  })

  it('leaves a resolved ticket with an unreadable date out of today', () => {
    const now = Date.parse('2026-12-26T20:00:00Z')
    const tickets = [{ status: 'resolved', resolved_at: 'not a date' }]
    expect(summarizeTickets(tickets, now, 'America/New_York').resolvedToday).toBe(0)
    expect(summarizeTickets(tickets, now).resolvedToday).toBe(0)
  })
})

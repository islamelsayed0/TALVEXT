import { describe, expect, it } from 'vitest'

import {
  barKind,
  joinNames,
  shortAge,
  sparklineGeometry,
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
})

describe('barKind', () => {
  it('maps a check status to a bar kind', () => {
    expect(barKind('up')).toBe('up')
    expect(barKind('down')).toBe('down')
    expect(barKind('timeout')).toBe('pending')
  })
})

describe('shortAge', () => {
  const now = Date.parse('2026-07-24T12:00:00Z')
  it('is compact across scales', () => {
    expect(shortAge('2026-07-24T11:59:30Z', now)).toBe('30s')
    expect(shortAge('2026-07-24T11:46:00Z', now)).toBe('14m')
    expect(shortAge('2026-07-24T10:00:00Z', now)).toBe('2h')
    expect(shortAge('2026-07-18T12:00:00Z', now)).toBe('6d')
  })
})

describe('sparklineGeometry', () => {
  it('is null below two points, so the caller shows an empty state', () => {
    expect(sparklineGeometry([])).toBeNull()
    expect(sparklineGeometry([200])).toBeNull()
  })
  it('draws a closed area path from the points', () => {
    const geo = sparklineGeometry([100, 200], 200, 40)
    expect(geo).not.toBeNull()
    expect(geo!.line.startsWith('M0.0,')).toBe(true)
    expect(geo!.area.endsWith('L0,40 Z')).toBe(true)
  })
})

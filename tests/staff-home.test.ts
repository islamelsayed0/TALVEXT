import { existsSync, readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'

import { describe, expect, it } from 'vitest'

import {
  buildLately,
  requestLine,
  staffHeadline,
  titleFromMessage,
} from '@/app/dashboard/_staff/lib'

/**
 * The staff home is one screen with one obvious action. These are its rules:
 * what the headline may claim, how one text box becomes a request, and what
 * a person is told about the requests they already sent.
 */

describe('staffHeadline', () => {
  const base = { firstName: 'Dana', openIncidents: 0, monitoringFresh: true }

  it('greets the person by name and lights the name', () => {
    const h = staffHeadline(base)
    expect(h.title).toBe('Hi, Dana')
    expect(h.accent).toBe('Dana')
    expect(h.title).toContain(h.accent!)
  })

  it('greets without a name when there is none', () => {
    const h = staffHeadline({ ...base, firstName: null })
    expect(h.title).toBe('Hi there')
    expect(h.accent).toBeNull()
  })

  it('says nothing is known to be down only when monitoring is fresh', () => {
    expect(staffHeadline(base).subtitle).toBe(
      'Nothing is known to be down right now. If something is not working for you, tell your IT team below.',
    )
    const unsure = staffHeadline({ ...base, monitoringFresh: false })
    expect(unsure.subtitle).toBe(
      'If something is not working for you, tell your IT team below.',
    )
    expect(unsure.subtitle).not.toContain('Nothing is known')
  })

  it('never promises that everything works', () => {
    // Talvext watches some systems, not this person's own computer, so the
    // most it can say is that nothing is known to be down.
    for (const h of [
      staffHeadline(base),
      staffHeadline({ ...base, monitoringFresh: false }),
    ]) {
      const text = `${h.title} ${h.subtitle}`.toLowerCase()
      expect(text).not.toContain('everything is working')
      expect(text).not.toContain('working normally')
    }
  })

  it('leads with the outage when IT already knows about one', () => {
    const h = staffHeadline({ ...base, openIncidents: 2 })
    expect(h.title).toBe('IT is on it')
    expect(h.accent).toBe('on it')
    expect(h.subtitle).toBe(
      'Your IT team already knows something is down and is working on it. If your problem is something else, tell them below.',
    )
    // An outage outranks stale monitoring: an open incident is a fact.
    expect(
      staffHeadline({ ...base, openIncidents: 1, monitoringFresh: false }).title,
    ).toBe('IT is on it')
  })

  it('writes no hyphens into copy', () => {
    for (const h of [
      staffHeadline(base),
      staffHeadline({ ...base, monitoringFresh: false }),
      staffHeadline({ ...base, openIncidents: 1 }),
    ]) {
      expect(`${h.title} ${h.subtitle}`).not.toContain('-')
    }
  })
})

describe('titleFromMessage', () => {
  it('uses a short message whole', () => {
    expect(titleFromMessage('The printer will not print')).toBe(
      'The printer will not print',
    )
  })

  it('takes the first sentence of a longer message', () => {
    expect(
      titleFromMessage(
        'The printer will not print. It says offline every morning until someone restarts it.',
      ),
    ).toBe('The printer will not print')
    expect(titleFromMessage('Is the wifi down? I cannot load anything.')).toBe(
      'Is the wifi down?',
    )
  })

  it('takes the first line when the person pressed return', () => {
    expect(titleFromMessage('  Wifi drops\nin the break room all day  ')).toBe(
      'Wifi drops',
    )
  })

  it('cuts a very long sentence at a word, and says it was cut', () => {
    const long =
      'My laptop keeps showing a blue screen every time I open the scheduling program and then it restarts by itself'
    const title = titleFromMessage(long)
    expect(title.length).toBeLessThanOrEqual(81)
    expect(title.endsWith('…')).toBe(true)
    expect(long.startsWith(title.slice(0, -1))).toBe(true)
    expect(title.slice(0, -1).endsWith(' ')).toBe(false)
  })

  it('does not treat a decimal or an abbreviation dot as the end', () => {
    expect(titleFromMessage('Excel 16.2 will not open my file')).toBe(
      'Excel 16.2 will not open my file',
    )
  })

  it('is empty for an empty message', () => {
    expect(titleFromMessage('   \n  ')).toBe('')
  })
})

describe('requestLine', () => {
  const tz = 'America/New_York'
  const nowMs = Date.parse('2026-12-24T19:16:00Z')
  const t = (o: Partial<Parameters<typeof requestLine>[0]> = {}) => ({
    status: 'open',
    created_at: '2026-12-22T15:00:00Z',
    resolved_at: null,
    ...o,
  })

  it('tells a person their request is waiting, and since when', () => {
    expect(requestLine(t(), nowMs, tz)).toEqual({
      tone: 'pending',
      label: 'Waiting',
      detail: 'Sent on Dec 22. Waiting on your IT team.',
    })
    expect(
      requestLine(t({ created_at: '2026-12-24T14:30:00Z' }), nowMs, tz).detail,
    ).toBe('Sent at 9:30 AM. Waiting on your IT team.')
  })

  it('tells them when someone has picked it up', () => {
    expect(requestLine(t({ status: 'in_progress' }), nowMs, tz)).toEqual({
      tone: 'active',
      label: 'In progress',
      detail: 'Your IT team is working on it.',
    })
  })

  it('tells them when it was done', () => {
    expect(
      requestLine(
        t({ status: 'resolved', resolved_at: '2026-12-23T16:00:00Z' }),
        nowMs,
        tz,
      ),
    ).toEqual({ tone: 'up', label: 'Done', detail: 'Marked done on Dec 23.' })
    expect(requestLine(t({ status: 'resolved' }), nowMs, tz).detail).toBe(
      'Marked done.',
    )
  })

  it('says canceled in grey, never as a failure', () => {
    expect(requestLine(t({ status: 'canceled' }), nowMs, tz)).toEqual({
      tone: 'paused',
      label: 'Canceled',
      detail: 'This request was canceled.',
    })
  })

  it('gives an unknown status a neutral line instead of guessing', () => {
    expect(requestLine(t({ status: 'on_hold' }), nowMs, tz).tone).toBe('paused')
  })
})

describe('buildLately', () => {
  const mk = (id: string, submitted_by: string, updated_at: string) => ({
    id,
    submitted_by,
    updated_at,
    title: id,
    status: 'open',
    created_at: updated_at,
    resolved_at: null,
  })
  const tickets = [
    mk('a', 'me', '2026-12-20T10:00:00Z'),
    mk('b', 'someone-else', '2026-12-24T10:00:00Z'),
    mk('c', 'me', '2026-12-24T09:00:00Z'),
    mk('d', 'me', '2026-12-22T09:00:00Z'),
    mk('e', 'me', '2026-12-23T09:00:00Z'),
    mk('f', 'me', '2026-12-21T09:00:00Z'),
  ]

  it('shows only the requests this person sent', () => {
    // An admin opening the staff view can read every ticket in the office.
    // This screen is about their own.
    const { items } = buildLately({ tickets, userId: 'me' })
    expect(items.some((t) => t.id === 'b')).toBe(false)
  })

  it('shows the latest four, most recently touched first', () => {
    const { items, more } = buildLately({ tickets, userId: 'me' })
    expect(items.map((t) => t.id)).toEqual(['c', 'e', 'd', 'f'])
    expect(more).toBe(1)
  })

  it('is empty for someone who has sent nothing', () => {
    expect(buildLately({ tickets, userId: 'nobody' })).toEqual({
      items: [],
      more: 0,
    })
  })
})

describe('signed in screens sit on the plain background', () => {
  // The owner's call, 2026-12-25: the landing page's cable video distracted
  // from the content on signed in screens, so it is gone from all of them.
  // These read the source because a background is markup and class names
  // that no unit can observe, and one import would bring it back silently.
  const files = (dir: string): string[] =>
    readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) return files(full)
      return /\.tsx?$/.test(entry.name) ? [full] : []
    })
  const signedIn = files('src/app/dashboard')

  it('has no background video component left', () => {
    expect(existsSync('src/app/dashboard/_shell/cable-backdrop.tsx')).toBe(
      false,
    )
  })

  it('plays no video and loads no landing page media anywhere under the dashboard', () => {
    expect(signedIn.length).toBeGreaterThan(40)
    for (const file of signedIn) {
      const src = readFileSync(file, 'utf8')
      expect(src, file).not.toMatch(/<video\b/)
      expect(src, file).not.toMatch(/\/landing\//)
      expect(src, file).not.toMatch(/CableBackdrop/)
    }
  })

  it('keeps the glass frame to the one main landmark', () => {
    const glass = readFileSync('src/app/dashboard/_shell/glass.tsx', 'utf8')
    expect(glass).toContain('id="main-content"')
    expect(glass).not.toMatch(/Backdrop/)
  })

  it('leaves no veil for the video in the stylesheet', () => {
    expect(readFileSync('src/app/globals.css', 'utf8')).not.toContain(
      'today-veil',
    )
  })
})

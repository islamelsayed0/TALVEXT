import { readFileSync } from 'node:fs'

import { createElement, type ComponentProps } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

import { olderSentence, ownList, staffHeadline } from '@/app/dashboard/_staff/lib'
import { StaffHome } from '@/app/dashboard/_staff/ui'
import { navFor } from '@/app/dashboard/nav-items'

/**
 * Get support, as a person sees it: one card with one question and one
 * button, then what became of the requests they already sent. Rendered with
 * no session and no database, which is itself one of the rules: the screen
 * takes its send action as a prop.
 */

type Props = ComponentProps<typeof StaffHome>

const TZ = 'America/New_York'
const NOW = Date.parse('2026-12-24T19:16:00Z')

const request = (id: string, status: string, title: string) => ({
  id,
  title,
  status,
  created_at: '2026-12-22T15:00:00Z',
  resolved_at: status === 'resolved' ? '2026-12-23T16:00:00Z' : null,
})

const base: Props = {
  headline: staffHeadline({
    firstName: 'Dana',
    openIncidents: 0,
    monitoringFresh: true,
  }),
  error: null,
  defaultMessage: '',
  sendAction: async () => {},
  lately: [
    request('t1', 'open', 'Reception laptop cannot print'),
    request('t2', 'in_progress', 'New mouse'),
    request('t3', 'resolved', 'Badge will not open the back door'),
    request('t4', 'canceled', 'Headset keeps crackling'),
  ],
  more: 0,
  own: ownList(false),
  isAdmin: false,
  doors: [
    { href: '/dashboard/help/articles', label: 'Documents' },
    { href: '/dashboard/chat/new', label: 'Ask the assistant' },
  ],
  assistantNote: null,
  nowMs: NOW,
  timeZone: TZ,
}

const render = (over: Partial<Props> = {}) =>
  renderToStaticMarkup(createElement(StaffHome, { ...base, ...over }))

/** Visible text only: tags out, entities back. React appends a small form
 * replay script after a form with a function action; that is not copy. */
const text = (html: string) =>
  html
    .replace(/<script\b[\s\S]*?<\/script>/g, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#x27;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim()

describe('the card', () => {
  it('has one h1, and it is the question that names the text box', () => {
    const html = render()
    expect(html.match(/<h1\b/g)).toHaveLength(1)
    expect(html).toMatch(
      /<h1[^>]*><label for="ask">What do you need help with\?<\/label><\/h1>/,
    )
    expect(html).toMatch(/<textarea[^>]*id="ask"[^>]*name="message"/)
    expect(html).toContain('id="main-content"')
  })

  it('reads the hint with the box, and keeps the example out of the box', () => {
    const html = render()
    expect(html).toMatch(/<textarea[^>]*aria-describedby="ask-hint"/)
    expect(html).toMatch(/<p id="ask-hint"[^>]*>Say it in your own words\./)
    expect(html).not.toMatch(/<textarea[^>]*placeholder=/)
  })

  it('has one button, and it says Submit a request', () => {
    const buttons = [...render().matchAll(/<button\b[^>]*>(.*?)<\/button>/g)]
    expect(buttons.map((m) => text(m[1]))).toEqual(['Submit a request'])
    expect(buttons[0][0]).toContain('type="submit"')
  })

  it('says where the request goes without promising a team the office does not have', () => {
    const copy = text(render())
    expect(copy).toContain('Your request goes straight to your IT team.')
    expect(copy).not.toContain('right team')
  })

  it('says back a failed send as an alert, with the words the person typed kept', () => {
    const html = render({
      error: 'Tell us what is wrong first.',
      defaultMessage: 'The wifi drops in the break room',
    })
    expect(html).toMatch(/<p role="alert"[^>]*>Tell us what is wrong first\.<\/p>/)
    expect(html).toMatch(/<textarea[^>]*>The wifi drops in the break room<\/textarea>/)
    expect(render()).not.toContain('role="alert"')
  })

  it('leaves out the sketch controls with nothing behind them', () => {
    const html = render()
    expect(html).not.toMatch(/type="radio"|<fieldset|type="file"|type="search"/)
    const copy = text(html)
    expect(copy).not.toContain('What is it about')
    expect(copy).not.toContain('Add a picture')
  })
})

describe('what IT already knows', () => {
  it('is a quiet line over the card, not a second heading', () => {
    const html = render()
    expect(html.indexOf('Hi, Dana.')).toBeGreaterThan(-1)
    expect(html.indexOf('Hi, Dana.')).toBeLessThan(html.indexOf('<h1'))
    expect(text(html)).toContain(
      'Hi, Dana. Nothing is known to be down right now.',
    )
  })

  it('leads with the outage when there is one', () => {
    const copy = text(
      render({
        headline: staffHeadline({
          firstName: 'Dana',
          openIncidents: 1,
          monitoringFresh: true,
        }),
      }),
    )
    expect(copy).toContain(
      'IT is on it. Your IT team already knows something is down',
    )
    expect(copy).not.toContain('Nothing is known to be down')
  })
})

describe('the recent requests', () => {
  it('is a real table with the three column headers', () => {
    const html = render()
    expect(html.match(/<table\b/g)).toHaveLength(1)
    expect(html).not.toMatch(/<th\b(?![^>]*scope="col")/)
    for (const header of ['Status', 'What', 'Last update']) {
      expect(html, header).toMatch(new RegExp(`<th[^>]*>${header}</th>`))
    }
  })

  it('says every state in a word beside its shape', () => {
    const html = render()
    for (const word of ['Waiting', 'In progress', 'Done', 'Canceled']) {
      expect(html, word).toMatch(
        new RegExp(`<span aria-hidden="true"[^>]*></span>${word}</span>`),
      )
    }
  })

  it('links each request to its own page and says what became of it', () => {
    const html = render()
    expect(html).toMatch(
      /<a[^>]*href="\/dashboard\/tickets\/t1"[^>]*>Reception laptop cannot print<\/a>/,
    )
    const copy = text(html)
    expect(copy).toContain('Sent on Dec 22. Waiting on your IT team.')
    expect(copy).toContain('Marked done on Dec 23.')
  })

  it('says what the table is for when nothing has been sent', () => {
    const html = render({ lately: [] })
    expect(html.match(/<table\b/g)).toHaveLength(1)
    expect(text(html)).toContain(
      'You have not sent a request yet. When you do, it shows up here.',
    )
  })

  it('names the full list as the person s own menu names it', () => {
    for (const isAdmin of [false, true]) {
      const menu = navFor(isAdmin).find((i) => i.href === '/dashboard/tickets')
      const html = render({ own: ownList(isAdmin), isAdmin })
      expect(html).toMatch(
        new RegExp(`<a[^>]*href="/dashboard/tickets"[^>]*>${menu!.label}</a>`),
      )
    }
    expect(ownList(false).all.label).toBe('My requests')
    expect(ownList(true).all.label).toBe('Tickets')
    expect(text(render())).toContain('Your recent requests')
    expect(text(render({ own: ownList(true), isAdmin: true }))).toContain(
      'Your recent tickets',
    )
  })

  it('counts the older ones only when there are any', () => {
    expect(olderSentence(0, false)).toBeNull()
    expect(olderSentence(1, false)).toBe('You have one older request.')
    expect(olderSentence(3, true)).toBe('You have 3 older tickets.')
    expect(text(render())).not.toContain('older')
    const html = render({ more: 3 })
    expect(text(html)).toContain('You have 3 older requests. See all of them .')
    // A link inside a sentence is underlined, never marked by color alone.
    expect(html).toMatch(/<a class="[^"]*\bunderline\b[^"]*"[^>]*>See all of them<\/a>/)
  })

  it('opens the whole list from See all of them, not the recent one', () => {
    // The sentence counts every older request, finished long ago included.
    // The recent view leaves those out, so for a member the link has to ask
    // for everything or it can land on an empty list.
    const seeAll = (html: string) =>
      /<a\b[^>]*href="([^"]*)"[^>]*>See all of them<\/a>/.exec(html)?.[1]
    expect(ownList(false).everything).toBe('/dashboard/tickets?show=all')
    expect(seeAll(render({ more: 2 }))).toBe('/dashboard/tickets?show=all')
    // An admin's list is the queue, which holds every ticket whatever its
    // age and has no recent view to fall into.
    expect(ownList(true).everything).toBe('/dashboard/tickets')
    expect(seeAll(render({ own: ownList(true), isAdmin: true, more: 2 }))).toBe(
      '/dashboard/tickets',
    )
    // The link beside the title is still the page as the menu names it.
    expect(ownList(false).all.href).toBe('/dashboard/tickets')
  })
})

describe('the other places to go', () => {
  it('draws only the doors it is given', () => {
    const html = render()
    expect(html).toMatch(/<a[^>]*href="\/dashboard\/help\/articles"[^>]*>Documents<\/a>/)
    expect(html).toMatch(/<a[^>]*href="\/dashboard\/chat\/new"[^>]*>Ask the assistant<\/a>/)
    const none = render({ doors: [] })
    expect(none).not.toContain('aria-label="More"')
    expect(none).not.toContain('Ask the assistant')
  })

  it('says why the assistant is missing, in each case that needs saying', () => {
    expect(text(render({ assistantNote: 'capped' }))).toContain(
      'This month’s included AI answers are used up.',
    )
    expect(text(render({ assistantNote: 'unavailable' }))).toContain(
      'The assistant is unavailable right now.',
    )
    const admin = render({ assistantNote: 'admin-no-key' })
    expect(admin).toMatch(
      /<a class="[^"]*\bunderline\b[^"]*"[^>]*href="\/dashboard\/settings\/api-keys"[^>]*>Add an API key in settings<\/a>/,
    )
    expect(text(render())).not.toContain('assistant here too')
  })
})

describe('the rules every screen keeps', () => {
  const files = [
    'src/app/dashboard/_staff/ui.tsx',
    'src/app/dashboard/_staff/ask.tsx',
    'src/app/dashboard/help/page.tsx',
  ].map((f) => [f, readFileSync(f, 'utf8')] as const)

  it('writes no hyphens into copy, in any state', () => {
    for (const over of [
      {},
      { lately: [] },
      { more: 2 },
      { error: 'Tell us what is wrong first.' },
      { assistantNote: 'capped' as const },
      { assistantNote: 'unavailable' as const },
      { assistantNote: 'admin-no-key' as const },
      { own: ownList(true), isAdmin: true, more: 1 },
    ]) {
      expect(text(render(over))).not.toContain('-')
    }
  })

  it('never removes the focus ring', () => {
    for (const [file, src] of files) expect(src, file).not.toContain('outline-none')
  })

  it('keeps server code out of the screen: the action arrives as a prop', () => {
    const ui = files[0][1]
    expect(ui).not.toMatch(/from '\.\/actions'|@\/lib\/db|@clerk/)
    expect(files[2][1]).toContain('sendAction={sendToItAction}')
  })
})

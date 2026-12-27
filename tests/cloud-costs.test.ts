import { describe, expect, it } from 'vitest'

import {
  alertsCanReach,
  budgetAlertSentence,
  unusualDaySentence,
  axisTop,
  budgetState,
  comparisonSentence,
  connectCommand,
  connectCommandParts,
  costsHero,
  CREDITS,
  costsWindowStart,
  dayLabel,
  defaultExpiry,
  expiryDay,
  expiryNotice,
  formatMoney,
  headlineAmount,
  isRowId,
  localDay,
  OTHER_SERVICES,
  parseBudget,
  parseConnectForm,
  pickSubscription,
  pullState,
  subscriptionKey,
  subscriptionLabel,
  summarizeCosts,
  SUBSCRIPTION_PLACEHOLDER,
  whenLabel,
  type DailyCostRow,
} from '@/app/dashboard/_costs/lib'

/**
 * The cloud costs screen shows money, so its rules are tested as rules: which
 * month it is, what is added to what, what the page is allowed to claim, and
 * what the connect form accepts before anything is sent to Azure.
 */

const TZ = 'America/New_York'
// Thursday, December 17, 2026, 15:00 in New York.
const NOW = Date.parse('2026-12-17T20:00:00Z')

function row(day: string, total: number, services: Record<string, number> = {}, currency = 'USD'): DailyCostRow {
  return { day, total_cost: total, currency, by_service: services }
}

describe('the calendar', () => {
  it('uses the office day, not the UTC day', () => {
    // 03:30 UTC on Jan 1 is still Dec 31 in New York.
    const lateNight = Date.parse('2027-01-01T03:30:00Z')
    expect(localDay(lateNight, TZ)).toBe('2026-12-31')
    expect(localDay(lateNight, 'UTC')).toBe('2027-01-01')
  })

  it('starts the window on the first of last month, across a year end', () => {
    expect(costsWindowStart(NOW, TZ)).toBe('2026-11-01')
    expect(costsWindowStart(Date.parse('2027-01-15T12:00:00Z'), TZ)).toBe('2026-12-01')
  })

  it('labels a day bucket without shifting it', () => {
    expect(dayLabel('2026-12-01')).toBe('Dec 1')
    expect(dayLabel('2026-02-28')).toBe('Feb 28')
  })
})

describe('formatMoney', () => {
  it('shows cents by default and drops them when asked', () => {
    expect(formatMoney(1234.5, 'USD')).toBe('$1,234.50')
    expect(formatMoney(1234.5, 'USD', { whole: true })).toBe('$1,235')
  })

  it('uses the currency it is given', () => {
    expect(formatMoney(10, 'EUR')).toBe('€10.00')
  })

  it('does not throw on a currency code it does not know', () => {
    expect(formatMoney(10, 'not a code')).toBe('10.00 not a code')
  })

  it('keeps cents in the headline only while the amount is small', () => {
    expect(headlineAmount(42.5, 'USD')).toBe('$42.50')
    expect(headlineAmount(412.36, 'USD')).toBe('$412')
  })
})

describe('summarizeCosts', () => {
  const rows = [
    row('2026-11-01', 10),
    row('2026-11-02', 10),
    row('2026-11-03', 10),
    row('2026-11-30', 500),
    row('2026-12-01', 20, { 'Virtual Machines': 15, Storage: 5 }),
    row('2026-12-02', 30.5, { 'Virtual Machines': 20, Storage: 4, Bandwidth: 2 }),
  ]

  it('adds up this month only', () => {
    const s = summarizeCosts({ rows, nowMs: NOW, timeZone: TZ })
    expect(s.month).toBe('December')
    expect(s.lastMonth).toBe('November')
    expect(s.monthToDate).toBe(50.5)
    expect(s.currency).toBe('USD')
    expect(s.latestDay).toBe('2026-12-02')
  })

  it('compares with the same point last month, not all of it', () => {
    const s = summarizeCosts({ rows, nowMs: NOW, timeZone: TZ })
    // Dec has rows through the 2nd, so November counts its 1st and 2nd only.
    expect(s.lastMonthSamePoint).toBe(20)
  })

  it('gives every day of the month a slot, empty where there is no row', () => {
    const s = summarizeCosts({ rows, nowMs: NOW, timeZone: TZ })
    expect(s.days).toHaveLength(31)
    expect(s.days[0]).toEqual({ day: '2026-12-01', dayOfMonth: 1, cost: 20 })
    expect(s.days[2].cost).toBeNull()
  })

  it('keeps a real zero apart from a missing day', () => {
    const s = summarizeCosts({
      rows: [row('2026-12-01', 0), row('2026-12-03', 4)],
      nowMs: NOW,
      timeZone: TZ,
    })
    expect(s.days[0].cost).toBe(0)
    expect(s.days[1].cost).toBeNull()
  })

  it('ranks services and takes the remainder from the day totals', () => {
    const s = summarizeCosts({ rows, nowMs: NOW, timeZone: TZ })
    expect(s.services.map((x) => x.name)).toEqual([
      'Virtual Machines',
      'Storage',
      'Bandwidth',
      OTHER_SERVICES,
    ])
    expect(s.services[0].cost).toBe(35)
    // 50.50 in total, 46 named: the rest is 4.50.
    expect(s.services[3].cost).toBe(4.5)
    const sum = s.services.reduce((n, x) => n + x.cost, 0)
    expect(Math.round(sum * 100) / 100).toBe(s.monthToDate)
  })

  it('folds past six services into everything else', () => {
    const many: Record<string, number> = {}
    for (let i = 1; i <= 9; i++) many[`Service ${i}`] = i
    const s = summarizeCosts({
      rows: [row('2026-12-01', 45, many)],
      nowMs: NOW,
      timeZone: TZ,
    })
    expect(s.services).toHaveLength(7)
    expect(s.services[0]).toEqual({ name: 'Service 9', cost: 9 })
    expect(s.services[6]).toEqual({ name: OTHER_SERVICES, cost: 6 })
  })

  it('shows a credit as a credit, so the rows still add up to the headline', () => {
    const s = summarizeCosts({
      rows: [row('2026-12-01', 100, { 'Virtual Machines': 300, Refund: -200 })],
      nowMs: NOW,
      timeZone: TZ,
    })
    expect(s.monthToDate).toBe(100)
    expect(s.services).toEqual([
      { name: 'Virtual Machines', cost: 300 },
      { name: CREDITS, cost: -200 },
    ])
    const sum = s.services.reduce((n, x) => n + x.cost, 0)
    expect(sum).toBe(s.monthToDate)
  })

  it('knows what all of last month came to', () => {
    const s = summarizeCosts({ rows, nowMs: NOW, timeZone: TZ })
    expect(s.lastMonthTotal).toBe(530)
    expect(summarizeCosts({ rows: [], nowMs: NOW, timeZone: TZ }).lastMonthTotal).toBeNull()
  })

  it('names the single highest day', () => {
    const s = summarizeCosts({ rows, nowMs: NOW, timeZone: TZ })
    expect(s.peak).toEqual({ day: '2026-12-02', cost: 30.5 })
  })

  it('never adds two currencies together', () => {
    const s = summarizeCosts({
      rows: [row('2026-12-01', 100, {}, 'EUR'), row('2026-12-02', 20, {}, 'USD')],
      nowMs: NOW,
      timeZone: TZ,
    })
    expect(s.currency).toBe('USD')
    expect(s.monthToDate).toBe(20)
  })

  it('has no comparison when last month has no rows', () => {
    const s = summarizeCosts({ rows: [row('2026-12-01', 5)], nowMs: NOW, timeZone: TZ })
    expect(s.lastMonthSamePoint).toBeNull()
    expect(comparisonSentence(s)).toBeNull()
  })

  it('is empty, not broken, with no rows at all', () => {
    const s = summarizeCosts({ rows: [], nowMs: NOW, timeZone: TZ })
    expect(s.currency).toBeNull()
    expect(s.monthToDate).toBe(0)
    expect(s.latestDay).toBeNull()
    expect(s.peak).toBeNull()
    expect(s.services).toEqual([])
    expect(s.days).toHaveLength(31)
  })

  it('handles a month that has only last month’s rows so far', () => {
    const s = summarizeCosts({ rows: [row('2026-11-05', 9)], nowMs: NOW, timeZone: TZ })
    expect(s.monthToDate).toBe(0)
    expect(s.lastMonthSamePoint).toBe(0)
  })
})

describe('comparisonSentence', () => {
  const base = summarizeCosts({ rows: [], nowMs: NOW, timeZone: TZ })

  it('says more, less, or the same, with the amount', () => {
    const at = (monthToDate: number, last: number) =>
      comparisonSentence({ ...base, currency: 'USD', monthToDate, lastMonthSamePoint: last })
    expect(at(120, 100)).toBe('That is $20.00 more than at this point in November.')
    expect(at(80, 100)).toBe('That is $20.00 less than at this point in November.')
    expect(at(100, 100)).toBe('That matches this point in November.')
  })
})

describe('budgetState', () => {
  it('is nothing without a budget', () => {
    expect(budgetState(50, null, 'USD')).toBeNull()
  })

  it('is within budget under 80%', () => {
    const b = budgetState(300, 600, 'USD')!
    expect(b.tone).toBe('up')
    expect(b.label).toBe('Within budget')
    expect(b.sentence).toBe('That is 50% of your $600 budget.')
  })

  it('is close from 80% up to the budget itself', () => {
    expect(budgetState(480, 600, 'USD')!.label).toBe('Close to budget')
    expect(budgetState(480, 600, 'USD')!.tone).toBe('pending')
    expect(budgetState(600, 600, 'USD')!.label).toBe('Close to budget')
  })

  it('is over once the month passes it, and says by how much', () => {
    const b = budgetState(640.25, 600, 'USD')!
    expect(b.tone).toBe('down')
    expect(b.label).toBe('Over budget')
    expect(b.sentence).toBe('You are $40.25 over your $600 budget.')
  })

  it('never says 80% beside Within budget', () => {
    const b = budgetState(79.6, 100, 'USD')!
    expect(b.label).toBe('Within budget')
    expect(b.sentence).toBe('That is 79% of your $100 budget.')
    expect(budgetState(99.99, 100, 'USD')!.sentence).toContain('99%')
  })

  it('carries a word for every state, never a color alone', () => {
    for (const spent of [1, 500, 700]) {
      expect(budgetState(spent, 600, 'USD')!.label.length).toBeGreaterThan(0)
    }
  })
})

describe('pullState', () => {
  const DAY = 24 * 60 * 60 * 1000
  const ago = (ms: number) => new Date(NOW - ms).toISOString()

  it('is waiting before the first pull', () => {
    expect(pullState({ lastPullStatus: null, lastSuccessAt: null }, NOW)).toEqual({
      kind: 'waiting',
    })
  })

  it('says so when the first pull failed', () => {
    expect(pullState({ lastPullStatus: 'failed', lastSuccessAt: null }, NOW)).toEqual({
      kind: 'failed-first',
    })
  })

  it('stays fresh through one quiet day', () => {
    const at = ago(1.5 * DAY)
    expect(pullState({ lastPullStatus: 'failed', lastSuccessAt: at }, NOW)).toEqual({
      kind: 'fresh',
      at,
    })
  })

  it('goes stale after two days without a success', () => {
    const since = ago(2 * DAY + 60_000)
    expect(pullState({ lastPullStatus: 'failed', lastSuccessAt: since }, NOW)).toEqual({
      kind: 'stale',
      since,
    })
  })
})

describe('expiryNotice', () => {
  it('says nothing when the date is unknown or far off', () => {
    expect(expiryNotice(null, NOW)).toBeNull()
    expect(expiryNotice('2027-06-01T00:00:00Z', NOW)).toBeNull()
  })

  it('warns inside fourteen days', () => {
    const n = expiryNotice('2026-12-28T00:00:00.000Z', NOW)!
    expect(n.tone).toBe('pending')
    expect(n.label).toBe('Password expires soon')
    // The date the admin entered, not the evening before in the office.
    expect(n.sentence).toContain('Dec 28')
    expect(expiryDay('2026-12-28T00:00:00.000Z')).toBe('2026-12-28')
  })

  it('says expired once the date has passed', () => {
    const n = expiryNotice('2026-12-10T12:00:00Z', NOW)!
    expect(n.tone).toBe('down')
    expect(n.label).toBe('Password expired')
  })
})

describe('axisTop', () => {
  it('rounds up to a clean number', () => {
    expect(axisTop(18.4)).toBe(20)
    expect(axisTop(21)).toBe(25)
    expect(axisTop(47)).toBe(50)
    expect(axisTop(100)).toBe(100)
    expect(axisTop(101)).toBe(150)
    expect(axisTop(0.37)).toBe(0.4)
    // The columns use most of the plot: the top is never double the peak.
    for (const max of [0.9, 3.3, 11, 54.68, 260, 1900]) {
      expect(axisTop(max)).toBeGreaterThanOrEqual(max)
      expect(axisTop(max)).toBeLessThan(max * 1.6)
    }
  })

  it('still gives an axis when nothing was spent', () => {
    expect(axisTop(0)).toBe(1)
  })

  it('never returns zero, however small the highest day', () => {
    for (const max of [0.004, 0.0001, 0.01, 0.02]) {
      expect(axisTop(max)).toBeGreaterThan(0)
      expect(axisTop(max)).toBeGreaterThanOrEqual(max)
    }
  })
})

describe('parseConnectForm', () => {
  const good = {
    subscriptionId: ' 11111111-AAAA-4111-8111-111111111111 ',
    tenantId: '22222222-aaaa-4222-8222-222222222222',
    clientId: '33333333-aaaa-4333-8333-333333333333',
    clientSecret: '  not-a-real-secret-value  ',
    expiresOn: '2027-12-17',
  }

  it('accepts the four values and tidies them', () => {
    const r = parseConnectForm(good, NOW)
    expect(r.ok).toBe(true)
    if (!r.ok) return
    if (r.value.kind !== 'secret') throw new Error('Expected the password way.')
    expect(r.value.subscriptionId).toBe('11111111-aaaa-4111-8111-111111111111')
    expect(r.value.clientSecret).toBe('not-a-real-secret-value')
    expect(r.value.expiresAt).toBe('2027-12-17T00:00:00.000Z')
  })

  it('says which id is wrong', () => {
    const bad = (patch: Partial<typeof good>) => {
      const r = parseConnectForm({ ...good, ...patch }, NOW)
      return r.ok ? '' : r.error
    }
    expect(bad({ subscriptionId: 'nope' })).toContain('subscription id')
    expect(bad({ tenantId: '' })).toContain('tenant')
    expect(bad({ clientId: '1234' })).toContain('appId')
  })

  it('asks for the password when it is missing or cut short', () => {
    const r1 = parseConnectForm({ ...good, clientSecret: '   ' }, NOW)
    expect(r1.ok ? '' : r1.error).toContain('Paste the password')
    const r2 = parseConnectForm({ ...good, clientSecret: 'abc' }, NOW)
    expect(r2.ok ? '' : r2.error).toContain('too short')
  })

  it('never repeats the secret in an error', () => {
    const secret = 'abc'
    const r = parseConnectForm({ ...good, clientSecret: secret, tenantId: 'x' }, NOW)
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.error).not.toContain(secret)
  })

  it('lets the expiry be empty, and refuses one in the past', () => {
    const none = parseConnectForm({ ...good, expiresOn: '' }, NOW)
    expect(none.ok && none.value.kind === 'secret' && none.value.expiresAt).toBeNull()
    const past = parseConnectForm({ ...good, expiresOn: '2026-01-01' }, NOW)
    expect(past.ok ? '' : past.error).toContain('already passed')
    const junk = parseConnectForm({ ...good, expiresOn: 'next year' }, NOW)
    expect(junk.ok ? '' : junk.error).toContain('as a date')
  })
})

describe('parseBudget', () => {
  it('reads a plain amount, with or without commas', () => {
    expect(parseBudget('600')).toEqual({ ok: true, value: 600 })
    expect(parseBudget(' 1,250.50 ')).toEqual({ ok: true, value: 1250.5 })
  })

  it('treats empty as no budget', () => {
    expect(parseBudget('  ')).toEqual({ ok: true, value: null })
  })

  it('refuses zero, a negative and words', () => {
    for (const raw of ['0', '-5', 'lots']) {
      expect(parseBudget(raw).ok).toBe(false)
    }
  })

  it('refuses a decimal comma instead of guessing what it means', () => {
    // "1,5" could be one and a half or a typo for 1,500. Saving 15 is wrong
    // either way.
    for (const raw of ['1,5', '12,50', '1,25,000']) {
      expect(parseBudget(raw).ok, raw).toBe(false)
    }
    expect(parseBudget('12,500')).toEqual({ ok: true, value: 12500 })
  })

  it('refuses anything that is not plain digits', () => {
    for (const raw of ['1e5', '0x10', '0.004', '5.', '.5', '1 000', '$600']) {
      expect(parseBudget(raw).ok, raw).toBe(false)
    }
    expect(parseBudget('0.01')).toEqual({ ok: true, value: 0.01 })
  })
})

describe('connectCommand', () => {
  it('asks for the read only cost role on one subscription', () => {
    const cmd = connectCommand('11111111-aaaa-4111-8111-111111111111')
    expect(cmd).toContain('--role "Cost Management Reader"')
    expect(cmd).toContain('--scopes /subscriptions/11111111-aaaa-4111-8111-111111111111')
    expect(cmd).not.toMatch(/Contributor|Owner/)
  })

  it('never puts unchecked text into the command', () => {
    const cmd = connectCommand('x; rm -rf ~')
    expect(cmd).toContain(`/subscriptions/${SUBSCRIPTION_PLACEHOLDER}`)
    expect(cmd).not.toContain('rm -rf')
  })

  it('comes in pieces that join back into the one line', () => {
    const id = '11111111-aaaa-4111-8111-111111111111'
    expect(connectCommandParts(id).join(' ')).toBe(connectCommand(id))
    expect(connectCommandParts(id)).toHaveLength(5)
  })

  it('defaults the expiry to a year out, matching the command', () => {
    expect(connectCommand()).toContain('--years 1')
    expect(defaultExpiry(NOW)).toBe('2027-12-17')
  })
})

describe('whenLabel', () => {
  it('says today, yesterday, or the day', () => {
    expect(whenLabel('2026-12-17T11:02:00Z', NOW, TZ)).toBe('today at 6:02 AM')
    expect(whenLabel('2026-12-16T22:30:00Z', NOW, TZ)).toBe('yesterday at 5:30 PM')
    expect(whenLabel('2026-12-10T11:02:00Z', NOW, TZ)).toBe('on Dec 10')
  })

  it('goes by the office day, not the UTC day', () => {
    // 02:00 UTC on the 17th is 9 PM on the 16th in New York.
    expect(whenLabel('2026-12-17T02:00:00Z', NOW, TZ)).toBe('yesterday at 9:00 PM')
  })
})

describe('pickSubscription', () => {
  const A = '11111111-aaaa-4111-8111-111111111111'
  const B = '44444444-bbbb-4444-8444-444444444444'
  const OLD = '99999999-cccc-4999-8999-999999999999'

  it('has nothing to show for an org with nothing', () => {
    expect(pickSubscription({ connected: [], withHistory: [], wanted: '' })).toEqual({
      choices: [],
      selected: null,
    })
  })

  it('lists connected ones first, then ones with only history left', () => {
    const { choices, selected } = pickSubscription({
      connected: [B, A],
      withHistory: [OLD, A, A, B],
      wanted: '',
    })
    expect(choices.map((c) => c.subscriptionId)).toEqual([B, A, OLD])
    expect(choices.map((c) => c.connected)).toEqual([true, true, false])
    expect(selected?.subscriptionId).toBe(B)
  })

  it('follows the address when it names one, and ignores one it does not know', () => {
    const input = { connected: [A, B], withHistory: [] }
    expect(
      pickSubscription({ ...input, wanted: subscriptionKey(B) }).selected?.subscriptionId,
    ).toBe(B)
    expect(pickSubscription({ ...input, wanted: 'nope' }).selected?.subscriptionId).toBe(A)
  })

  it('never puts the whole subscription id in the address or the label', () => {
    expect(subscriptionKey(A)).toBe('111111111111')
    expect(subscriptionLabel(A)).toBe('Subscription ending 1111')
    expect(subscriptionKey(A)).not.toBe(A)
  })
})

describe('costsHero', () => {
  const DAY = 24 * 60 * 60 * 1000
  const fresh = { kind: 'fresh' as const, at: '2026-12-17T11:02:00Z' }
  const none = summarizeCosts({ rows: [], nowMs: NOW, timeZone: TZ })
  const base = {
    entitled: true,
    connected: true,
    pull: fresh,
    summary: none,
    budgetSentence: null,
    nowMs: NOW,
    timeZone: TZ,
  }

  it('leads with the month once Azure has reported a day of it', () => {
    const summary = summarizeCosts({
      rows: [row('2026-11-01', 10), row('2026-12-01', 412.36)],
      nowMs: NOW,
      timeZone: TZ,
    })
    const h = costsHero({ ...base, summary, budgetSentence: 'That is 69% of your $600 budget.' })
    expect(h.title).toBe('$412 this month')
    expect(h.accent).toBe('$412')
    expect(h.subtitle).toBe(
      'That is $402.36 more than at this point in November. That is 69% of your $600 budget.',
    )
    expect(h.note).toBe('Updated today at 6:02 AM.')
  })

  it('never shows a zero for a month Azure has not reported yet', () => {
    // The first of the month: last month is in, this month has no row.
    const summary = summarizeCosts({
      rows: [row('2026-11-05', 9), row('2026-11-06', 11.5)],
      nowMs: NOW,
      timeZone: TZ,
    })
    const h = costsHero({ ...base, summary })
    expect(h.title).toBe('Nothing for December yet')
    expect(h.title).not.toContain('$')
    expect(h.subtitle).toBe(
      'Azure has not reported a cost for December yet. November came to $20.50.',
    )
    expect(h.subtitle).not.toContain('matches')
  })

  it('explains the plan before anything else when there are no numbers', () => {
    const h = costsHero({ ...base, entitled: false, connected: false, pull: null })
    expect(h.title).toBe('Cloud costs')
  })

  it('invites a connection when there is none', () => {
    const h = costsHero({ ...base, connected: false, pull: null, summary: null })
    expect(h.title).toBe('See what Azure costs')
    expect(h.title).toContain(h.accent!)
  })

  it('says it is waiting before the first pull', () => {
    expect(costsHero({ ...base, pull: { kind: 'waiting' } }).title).toBe('Waiting on Azure')
  })

  it('promises the first numbers within a day, which is how often costs are read', () => {
    // Costs are collected by a daily job, so a connection made just after
    // today's run waits for tomorrow's. The sentence used to say a few
    // minutes, which was true only while the pull rode the five minute sweep.
    const h = costsHero({ ...base, pull: { kind: 'waiting' } })
    expect(h.subtitle).toContain('once a day')
    expect(h.subtitle).toContain('within a day')
    expect(h.subtitle).not.toMatch(/minutes/)
    expect(h.subtitle).not.toContain('-')
  })

  it('says the first read is under way, since a save starts one', () => {
    // Waiting is now the short gap while the pull made at save is still
    // running, so the page says to look again before it talks about a day.
    const h = costsHero({ ...base, pull: { kind: 'waiting' } })
    expect(h.subtitle).toContain('reading its costs now')
    expect(h.subtitle).toContain('Reload this page')
    expect(h.subtitle.indexOf('Reload this page')).toBeLessThan(h.subtitle.indexOf('once a day'))
  })

  it('tells the admin a refused first pull can be tried again by connecting again', () => {
    const azure = costsHero({ ...base, pull: { kind: 'failed-first' } })
    expect(azure.subtitle).toContain('Connect the subscription again')
    expect(azure.subtitle).toContain('tries again tomorrow')
    expect(azure.subtitle).not.toContain('-')
  })

  it('says so when the first pull was refused', () => {
    const h = costsHero({ ...base, pull: { kind: 'failed-first' } })
    expect(h.title).toBe('Azure said no')
    expect(h.subtitle).toContain('tries again tomorrow')
  })

  it('does not call a connection healthy once Azure has stopped answering', () => {
    // Answered once with no costs, then went quiet for days.
    const since = new Date(NOW - 5 * DAY).toISOString()
    const h = costsHero({ ...base, pull: { kind: 'stale', since } })
    expect(h.title).toBe('Azure has gone quiet')
    expect(h.subtitle).toContain('Dec 12')
    expect(h.subtitle).not.toContain('Azure answered and reported no costs')
  })

  it('says nothing was spent only while the answer is fresh', () => {
    const h = costsHero(base)
    expect(h.title).toBe('Nothing spent yet')
    expect(h.note).toBe('Checked today at 6:02 AM.')
  })

  it('lights a word that is really in the title, every time', () => {
    for (const pull of [fresh, { kind: 'waiting' as const }, { kind: 'failed-first' as const }]) {
      const h = costsHero({ ...base, pull })
      if (h.accent) expect(h.title).toContain(h.accent)
    }
  })
})

describe('isRowId', () => {
  it('accepts a row id and nothing else', () => {
    expect(isRowId('c0a8012e-5d3f-4b1a-9e21-000000000001')).toBe(true)
    for (const bad of ['', 'abc', "1' or '1'='1", 'c0a8012e-5d3f-4b1a-9e21-00000000000']) {
      expect(isRowId(bad), bad).toBe(false)
    }
  })
})

describe('what the page says about alerts', () => {
  it('counts an email, a Discord webhook or a Slack webhook as somewhere to send', () => {
    const none = { notification_email: null, discord_webhook: null, slack_webhook: null }
    expect(alertsCanReach(null)).toBe(false)
    expect(alertsCanReach(none)).toBe(false)
    expect(
      alertsCanReach({ notification_email: '  ', discord_webhook: '', slack_webhook: ' ' }),
    ).toBe(false)
    expect(alertsCanReach({ ...none, notification_email: 'it@example.com' })).toBe(true)
    expect(
      alertsCanReach({ ...none, discord_webhook: 'https://discord.com/api/webhooks/1/x' }),
    ).toBe(true)
    expect(
      alertsCanReach({ ...none, slack_webhook: 'https://hooks.slack.com/services/T000/B000/x' }),
    ).toBe(true)
  })

  it('promises an alert only when one can be delivered', () => {
    expect(budgetAlertSentence(true)).toBe('One alert goes out the day a month passes the budget.')
    expect(budgetAlertSentence(false)).toContain('Nobody is alerted')
  })

  it('describes an unusual recent day in the same words as the email', () => {
    const rows = []
    for (let d = 1; d <= 16; d++) {
      rows.push(row(`2026-12-${String(d).padStart(2, '0')}`, d === 16 ? 60 : 25, {
        'Virtual Machines': d === 16 ? 50 : 15,
        Storage: 10,
      }))
    }
    expect(unusualDaySentence(rows, NOW)).toBe(
      'Azure cost $60.00 on Dec 16. A typical day in the two weeks before was $25.00. Most of the rise came from Virtual Machines.',
    )
    expect(unusualDaySentence(rows.slice(0, 15), NOW)).toBeNull()
  })
})

import { readFileSync } from 'node:fs'

import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  buildCertExpiryEmbed,
  buildDownEmbed,
  buildRecoveredEmbed,
} from '@/lib/notifications/discord'
import { buildAnomalyAlert, buildBudgetAlert } from '@/lib/notifications/cost-alerts'
import {
  notifyCertExpiry,
  notifyCostAlert,
  notifyIncidentEvent,
  type NotifyChannelSettings,
  type NotifySenders,
} from '@/lib/notifications/dispatch'
import { buildDownEmail, buildRecoveredEmail } from '@/lib/notifications/email'
import {
  buildTestSlackMessage,
  normalizeSlackWebhookUrl,
  postSlackWebhook,
  slackMessageFromEmbed,
  type SlackMessage,
} from '@/lib/notifications/slack'

// Slack, the third alert channel (docs/DECISIONS.md 2026-12-27). Everything
// here is pure, or runs against injected senders or a stubbed fetch: no
// network, no database, and no real webhook address anywhere. The addresses
// below are shaped like Slack's and are deliberately too short to be one.

const SLACK = 'https://hooks.slack.com/services/T000/B000/fake'
const DISCORD = 'https://discord.com/api/webhooks/123/fake-token'
const MONITOR = { name: 'Prod API', url: 'https://api.example.com/health' }
const AT = '2026-07-27T10:00:00.000Z'

function settings(overrides: Partial<NotifyChannelSettings> = {}): NotifyChannelSettings {
  return {
    notificationEmail: null,
    discordWebhook: null,
    slackWebhook: null,
    emailOnOpen: true,
    emailOnResolve: true,
    alertCooldownMinutes: 30,
    ...overrides,
  }
}

/** Recording senders. Each channel can be told to throw or to refuse. */
function fakeSenders(fail: { email?: boolean; discord?: 'throw' | 'reject'; slack?: 'throw' | 'reject' } = {}) {
  const emailCalls: { to: string; subject: string; text: string }[] = []
  const discordCalls: { webhookUrl: string; title: string }[] = []
  const slackCalls: { webhookUrl: string; message: SlackMessage }[] = []
  const senders: NotifySenders = {
    sendEmail: async (input) => {
      emailCalls.push(input)
      if (fail.email) throw new Error('email provider down')
    },
    postDiscord: async (webhookUrl, embed) => {
      discordCalls.push({ webhookUrl, title: embed.title })
      if (fail.discord === 'throw') throw new Error('discord down')
      if (fail.discord === 'reject') return { ok: false, error: 'Discord returned HTTP 500' }
      return { ok: true }
    },
    postSlack: async (webhookUrl, message) => {
      slackCalls.push({ webhookUrl, message })
      if (fail.slack === 'throw') throw new Error('slack down')
      if (fail.slack === 'reject') return { ok: false, error: 'Slack returned HTTP 404' }
      return { ok: true }
    },
  }
  return { senders, emailCalls, discordCalls, slackCalls }
}

/** The log lines a run wrote, as the objects src/lib/log.ts printed. */
function loggedEvents(spy: { mock: { calls: unknown[][] } }): { event: string; detail?: { reason?: string } }[] {
  return spy.mock.calls.map((call) => JSON.parse(String(call[0])))
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('normalizeSlackWebhookUrl', () => {
  it('accepts an address shaped like the ones Slack issues', () => {
    expect(normalizeSlackWebhookUrl(SLACK)).toBe(SLACK)
    expect(
      normalizeSlackWebhookUrl('https://hooks.slack.com/services/T0AB12CD3/B0EF45GH6/abcDEF123xyz'),
    ).toBe('https://hooks.slack.com/services/T0AB12CD3/B0EF45GH6/abcDEF123xyz')
  })

  it('trims whitespace and lowercases the host', () => {
    expect(normalizeSlackWebhookUrl(`  ${SLACK}\n`)).toBe(SLACK)
    expect(normalizeSlackWebhookUrl('https://HOOKS.SLACK.COM/services/T000/B000/fake')).toBe(SLACK)
  })

  it('refuses http', () => {
    expect(normalizeSlackWebhookUrl('http://hooks.slack.com/services/T000/B000/fake')).toBeNull()
  })

  it('refuses every other host, Slack owned or not', () => {
    for (const address of [
      'https://slack.com/services/T000/B000/fake',
      'https://api.slack.com/services/T000/B000/fake',
      'https://hooks.slack-gov.com/services/T000/B000/fake',
      'https://discord.com/services/T000/B000/fake',
      'https://example.com/services/T000/B000/fake',
    ]) {
      expect(normalizeSlackWebhookUrl(address), address).toBeNull()
    }
  })

  it('refuses hosts that only look like Slack', () => {
    for (const address of [
      'https://hooks.slack.com.evil.example/services/T000/B000/fake',
      'https://hooks.slack.com.evil.com/services/T000/B000/fake',
      'https://evilhooks.slack.com/services/T000/B000/fake',
      'https://hooks-slack.com/services/T000/B000/fake',
      'https://hooks.slack.co/services/T000/B000/fake',
      'https://hooks.slack.com./services/T000/B000/fake',
      // The real host as a user name, the request going somewhere else.
      'https://hooks.slack.com@evil.example/services/T000/B000/fake',
      'https://hooks.slack.com%2Fservices@evil.example/services/T000/B000/fake',
      // A backslash is read as a slash, so the host here is evil.example.
      'https://evil.example\\@hooks.slack.com/services/T000/B000/fake',
    ]) {
      expect(normalizeSlackWebhookUrl(address), address).toBeNull()
    }
  })

  it('refuses an address that carries a user name or a password', () => {
    expect(
      normalizeSlackWebhookUrl('https://user:secret@hooks.slack.com/services/T000/B000/fake'),
    ).toBeNull()
    expect(
      normalizeSlackWebhookUrl('https://user@hooks.slack.com/services/T000/B000/fake'),
    ).toBeNull()
  })

  it('refuses internal addresses, however they are written', () => {
    for (const address of [
      'https://localhost/services/T000/B000/fake',
      'https://127.0.0.1/services/T000/B000/fake',
      'https://[::1]/services/T000/B000/fake',
      'https://10.0.0.5/services/T000/B000/fake',
      'https://192.168.1.10/services/T000/B000/fake',
      'https://169.254.169.254/latest/meta-data/',
      'http://169.254.169.254/latest/meta-data/',
      'https://2130706433/services/T000/B000/fake',
      'https://0x7f.0.0.1/services/T000/B000/fake',
      'https://metadata.google.internal/services/T000/B000/fake',
    ]) {
      expect(normalizeSlackWebhookUrl(address), address).toBeNull()
    }
  })

  it('refuses a port other than the default, even on the right host', () => {
    for (const address of [
      'https://hooks.slack.com:8443/services/T000/B000/fake',
      'https://hooks.slack.com:80/services/T000/B000/fake',
      'https://hooks.slack.com:444/services/T000/B000/fake',
      'https://hooks.slack.com:0/services/T000/B000/fake',
    ]) {
      expect(normalizeSlackWebhookUrl(address), address).toBeNull()
    }
  })

  it('reads an explicit :443 as the default port and returns the address without it', () => {
    // 443 is where https goes anyway, so this is the same destination. The
    // URL parser drops the default port before the port check sees it. What
    // is saved and posted to is the form without a port, which is also the
    // only form the column's check constraint admits.
    const normalized = normalizeSlackWebhookUrl('https://hooks.slack.com:443/services/T000/B000/fake')
    expect(normalized).toBe(SLACK)
    expect(normalized).not.toContain(':443')
    expect(new URL(normalized!).port).toBe('')
  })

  it('accepts letters, digits, underscores and dashes in the path, and nothing else', () => {
    expect(
      normalizeSlackWebhookUrl('https://hooks.slack.com/services/T0_AB-1/B0-EF_2/abc_DEF-123'),
    ).toBe('https://hooks.slack.com/services/T0_AB-1/B0-EF_2/abc_DEF-123')
    for (const address of [
      'https://hooks.slack.com/services/T000/B000/fa.ke',
      'https://hooks.slack.com/services/T000/B000/fa%20ke',
      'https://hooks.slack.com/services/T000/B000/fa+ke',
      'https://hooks.slack.com/services/T000/B000/fa~ke',
      'https://hooks.slack.com/services/T000/B000/fa:ke',
      'https://hooks.slack.com/services/T000/B000/fa;ke',
    ]) {
      expect(normalizeSlackWebhookUrl(address), address).toBeNull()
    }
  })

  it('applies the same path rule as the column constraint in migration 034', () => {
    const migration = readFileSync(
      'supabase/migrations/20261227230000_034_slack_webhook.sql',
      'utf8',
    )
    const inSql = migration.match(/slack_webhook ~ '\^https:\/\/hooks\\\.slack\\\.com(\/services\/[^']+)\$'/)
    expect(inSql, 'the constraint was not found in the migration').not.toBeNull()
    // The same alphabet and the same shape, read from the SQL itself.
    expect(inSql![1]).toBe('/services/[A-Za-z0-9_-]+(/[A-Za-z0-9_-]+)*')
    const fromSql = new RegExp(`^${inSql![1]}$`)
    for (const path of [
      '/services/T000/B000/fake',
      '/services/T0_AB-1/B0-EF_2/abc_DEF-123',
      '/services/',
      '/services/T000//fake',
      '/services/T000/B000/fake/',
      '/services/T000/B000/fa.ke',
    ]) {
      const viaCode = normalizeSlackWebhookUrl(`https://hooks.slack.com${path}`) !== null
      expect(viaCode, path).toBe(fromSql.test(path))
    }
  })

  it('refuses every path that is not under /services/', () => {
    for (const address of [
      'https://hooks.slack.com/',
      'https://hooks.slack.com/services',
      'https://hooks.slack.com/services/',
      'https://hooks.slack.com/triggers/T000/123/fake',
      'https://hooks.slack.com/workflows/T000/B000/fake',
      'https://hooks.slack.com/api/services/T000/B000/fake',
      // Dot segments resolve before the check, so these leave /services/.
      'https://hooks.slack.com/services/../admin',
      'https://hooks.slack.com/services/%2e%2e/admin',
      'https://hooks.slack.com/services/T000//fake',
      'https://hooks.slack.com/services/T000/B000/fake/',
    ]) {
      expect(normalizeSlackWebhookUrl(address), address).toBeNull()
    }
  })

  it('drops a query string and a fragment instead of sending them', () => {
    expect(normalizeSlackWebhookUrl(`${SLACK}?next=https://evil.example`)).toBe(SLACK)
    expect(normalizeSlackWebhookUrl(`${SLACK}#fragment`)).toBe(SLACK)
  })

  it('refuses other schemes, garbage and empty input', () => {
    for (const address of [
      'ftp://hooks.slack.com/services/T000/B000/fake',
      'file:///etc/passwd',
      'javascript:alert(1)',
      'hooks.slack.com/services/T000/B000/fake',
      'not a url',
      '',
      '   ',
    ]) {
      expect(normalizeSlackWebhookUrl(address), address).toBeNull()
    }
  })
})

describe('the Slack message', () => {
  const downEmbed = buildDownEmbed({
    monitorName: MONITOR.name,
    monitorUrl: MONITOR.url,
    occurredAtIso: AT,
    reopened: false,
  })
  const down = slackMessageFromEmbed(downEmbed)

  it('is plain text plus two section blocks, the shape in Slack\'s guide', () => {
    expect(Object.keys(down).sort()).toEqual(['blocks', 'text'])
    expect(down.blocks).toEqual([
      {
        type: 'section',
        text: {
          type: 'mrkdwn',
          text: '*Prod API is down*\nTwo checks in a row failed, so an incident is open.',
        },
      },
      {
        type: 'section',
        fields: [
          { type: 'mrkdwn', text: '*URL*\nhttps://api.example.com/health' },
          { type: 'mrkdwn', text: '*Down since*\n2026-07-27 10:00 UTC' },
        ],
      },
    ])
  })

  it('carries the whole alert in the text alone, for a notification or a plain client', () => {
    expect(down.text).toBe(
      [
        'Prod API is down',
        'Two checks in a row failed, so an incident is open.',
        'URL: https://api.example.com/health',
        'Down since: 2026-07-27 10:00 UTC',
      ].join('\n'),
    )
  })

  it('says the state in words, with no color and no emoji to carry it', () => {
    const recovered = slackMessageFromEmbed(
      buildRecoveredEmbed({ monitorName: MONITOR.name, monitorUrl: MONITOR.url, occurredAtIso: AT }),
    )
    expect(down.text).toContain('is down')
    expect(recovered.text).toContain('recovered')
    for (const message of [down, recovered]) {
      const body = JSON.stringify(message)
      expect(body).not.toMatch(/"color"|"attachments"/)
      // No emoji shortcode such as :red_circle: and no pictograph character.
      expect(body).not.toMatch(/:[a-z0-9_+-]+:/)
      expect(body).not.toMatch(/\p{Extended_Pictographic}/u)
    }
  })

  it('uses the same words as the Discord card and the email', () => {
    const recoveredEmbed = buildRecoveredEmbed({
      monitorName: MONITOR.name,
      monitorUrl: MONITOR.url,
      occurredAtIso: AT,
    })
    const recovered = slackMessageFromEmbed(recoveredEmbed)
    // The Discord card, word for word.
    expect(down.text).toContain(downEmbed.title)
    expect(down.text).toContain(downEmbed.description)
    expect(recovered.text).toContain(recoveredEmbed.title)
    expect(recovered.text).toContain(recoveredEmbed.description)
    // The email subject is the same headline behind its [Talvext] prefix.
    expect(
      buildDownEmail({ monitorName: MONITOR.name, monitorUrl: MONITOR.url, occurredAtIso: AT, reopened: false }).subject,
    ).toBe(`[Talvext] ${down.text.split('\n')[0]}`)
    expect(
      buildRecoveredEmail({ monitorName: MONITOR.name, monitorUrl: MONITOR.url, occurredAtIso: AT }).subject,
    ).toBe(`[Talvext] ${recovered.text.split('\n')[0]}`)
  })

  it('escapes the three characters Slack reads as control characters', () => {
    const message = slackMessageFromEmbed(
      buildDownEmbed({
        monitorName: 'Shop <!channel> & <https://evil.example|click>',
        monitorUrl: 'https://shop.example.com/?a=1&b=2',
        occurredAtIso: AT,
        reopened: false,
      }),
    )
    const body = JSON.stringify(message)
    expect(body).not.toContain('<!channel>')
    expect(body).not.toContain('<https://evil.example|click>')
    expect(message.text.split('\n')[0]).toBe(
      'Shop &lt;!channel&gt; &amp; &lt;https://evil.example|click&gt; is down',
    )
    expect(message.text).toContain('URL: https://shop.example.com/?a=1&amp;b=2')
  })

  it('leaves out the fields block when a card has no fields', () => {
    const message = slackMessageFromEmbed({ title: 'Only a title' })
    expect(message).toEqual({
      text: 'Only a title',
      blocks: [{ type: 'section', text: { type: 'mrkdwn', text: '*Only a title*' } }],
    })
  })

  it('stays inside Slack\'s limits for a section block', () => {
    const message = slackMessageFromEmbed({
      title: 'T'.repeat(200),
      description: 'd'.repeat(5000),
      fields: Array.from({ length: 14 }, (_, i) => ({ name: `Field ${i}`, value: 'v'.repeat(3000) })),
    })
    const [first, second] = message.blocks
    expect('text' in first && first.text.text.length).toBeLessThanOrEqual(3000)
    expect('fields' in second && second.fields.length).toBe(10)
    if ('fields' in second) {
      for (const field of second.fields) expect(field.text.length).toBeLessThanOrEqual(2000)
    }
  })

  it('has a test message that says it is a test and not an incident', () => {
    const message = buildTestSlackMessage()
    expect(message.text.toLowerCase()).toContain('test')
    expect(message.text).toContain('not a real incident')
    expect(message.text).toContain('Slack')
    expect(message.blocks).toHaveLength(1)
  })

  it('carries the certificate and cost alerts in the same shape', () => {
    const cert = slackMessageFromEmbed(
      buildCertExpiryEmbed({
        monitorName: MONITOR.name,
        monitorUrl: MONITOR.url,
        daysLeft: 0,
        expiresAtIso: AT,
        expired: true,
      }),
    )
    expect(cert.text.split('\n')[0]).toBe('Certificate for Prod API has expired')
    const budget = buildBudgetAlert({
      subscriptionId: '0f8c1a2b-3c4d-4e6f-8a8b-9c0d1e2f7c41',
      month: 'December',
      monthToDate: 612.4,
      budget: 600,
      currency: 'USD',
      costsUrl: 'https://app.example.com/dashboard/costs',
    })
    const cost = slackMessageFromEmbed(budget.embed)
    expect(cost.text.split('\n')[0]).toBe(budget.embed.title)
    expect(`[Talvext] ${cost.text.split('\n')[0]}`).toBe(budget.email.subject)
  })
})

describe('postSlackWebhook', () => {
  const message = buildTestSlackMessage()

  it('posts the message as JSON to the address, and nothing else', async () => {
    const fetchMock = vi.fn(async () => new Response('ok', { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)
    await expect(postSlackWebhook(SLACK, message)).resolves.toEqual({ ok: true })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe(SLACK)
    expect(init.method).toBe('POST')
    expect(init.headers).toEqual({ 'Content-Type': 'application/json' })
    expect(JSON.parse(String(init.body))).toEqual(message)
    // A redirect is refused, and the request has a time limit.
    expect(init.redirect).toBe('error')
    expect(init.signal).toBeInstanceOf(AbortSignal)
  })

  it('reports a refused post by its status code alone', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('no_service', { status: 404 })),
    )
    const result = await postSlackWebhook(SLACK, message)
    expect(result).toEqual({ ok: false, error: 'Slack returned HTTP 404' })
  })

  it('reports a failed request without throwing', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError(`fetch failed for ${SLACK}`)
      }),
    )
    const result = await postSlackWebhook(SLACK, message)
    expect(result).toEqual({ ok: false, error: 'Slack webhook request failed' })
  })

  it('reports a timeout the same way', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new DOMException('The operation was aborted due to timeout', 'TimeoutError')
      }),
    )
    await expect(postSlackWebhook(SLACK, message)).resolves.toEqual({
      ok: false,
      error: 'Slack webhook request failed',
    })
  })

  it('never puts the address or the response body in what it returns', async () => {
    for (const fetchImpl of [
      async () => new Response(`bad token in ${SLACK}`, { status: 403 }),
      async () => {
        throw new Error(SLACK)
      },
    ]) {
      vi.stubGlobal('fetch', vi.fn(fetchImpl))
      const result = await postSlackWebhook(SLACK, message)
      expect(JSON.stringify(result)).not.toContain('hooks.slack.com')
      expect(JSON.stringify(result)).not.toContain('fake')
      expect(JSON.stringify(result)).not.toContain('bad token')
    }
  })

  it('makes no request at all to an address that is not Slack', async () => {
    const fetchMock = vi.fn(async () => new Response('ok', { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)
    for (const address of [
      'http://169.254.169.254/latest/meta-data/',
      'https://localhost/services/T000/B000/fake',
      'https://hooks.slack.com.evil.example/services/T000/B000/fake',
      'https://user:secret@hooks.slack.com/services/T000/B000/fake',
      'http://hooks.slack.com/services/T000/B000/fake',
    ]) {
      const result = await postSlackWebhook(address, message)
      expect(result, address).toEqual({ ok: false, error: 'Slack webhook address is not valid' })
    }
    expect(fetchMock).not.toHaveBeenCalled()
  })
})

describe('Slack in the incident fan out', () => {
  const ctx = { occurredAtIso: AT, lastNotifiedAtIso: null }

  it('Slack only: posts the message, never emails, never touches Discord', async () => {
    const { senders, emailCalls, discordCalls, slackCalls } = fakeSenders()
    const { attempted } = await notifyIncidentEvent(
      settings({ slackWebhook: SLACK }),
      MONITOR, 'open', ctx, senders,
    )
    expect(attempted).toBe(true)
    expect(slackCalls).toHaveLength(1)
    expect(slackCalls[0].webhookUrl).toBe(SLACK)
    expect(slackCalls[0].message.text.split('\n')[0]).toBe('Prod API is down')
    expect(emailCalls).toHaveLength(0)
    expect(discordCalls).toHaveLength(0)
  })

  it('a recovery says recovered', async () => {
    const { senders, slackCalls } = fakeSenders()
    await notifyIncidentEvent(settings({ slackWebhook: SLACK }), MONITOR, 'resolve', ctx, senders)
    expect(slackCalls[0].message.text.split('\n')[0]).toBe('Prod API recovered')
  })

  it('a reopen says the incident reopened', async () => {
    const { senders, slackCalls } = fakeSenders()
    await notifyIncidentEvent(settings({ slackWebhook: SLACK }), MONITOR, 'reopen', ctx, senders)
    expect(slackCalls[0].message.text).toContain('reopened')
  })

  it('all three configured: all three fire, once each', async () => {
    const { senders, emailCalls, discordCalls, slackCalls } = fakeSenders()
    await notifyIncidentEvent(
      settings({ notificationEmail: 'ops@example.com', discordWebhook: DISCORD, slackWebhook: SLACK }),
      MONITOR, 'open', ctx, senders,
    )
    expect(emailCalls).toHaveLength(1)
    expect(discordCalls).toHaveLength(1)
    expect(slackCalls).toHaveLength(1)
    // Discord and Slack are told the same headline.
    expect(slackCalls[0].message.text.split('\n')[0]).toBe(discordCalls[0].title)
  })

  it('Slack is not configured: it is never called', async () => {
    const { senders, slackCalls } = fakeSenders()
    await notifyIncidentEvent(
      settings({ notificationEmail: 'ops@example.com', discordWebhook: DISCORD }),
      MONITOR, 'open', ctx, senders,
    )
    expect(slackCalls).toHaveLength(0)
    const blank = fakeSenders()
    const { attempted } = await notifyIncidentEvent(
      settings({ slackWebhook: '   ' }), MONITOR, 'open', ctx, blank.senders,
    )
    expect(attempted).toBe(false)
    expect(blank.slackCalls).toHaveLength(0)
  })

  it('the email toggles do not silence Slack', async () => {
    const { senders, emailCalls, slackCalls } = fakeSenders()
    await notifyIncidentEvent(
      settings({
        notificationEmail: 'ops@example.com',
        slackWebhook: SLACK,
        emailOnOpen: false,
        emailOnResolve: false,
      }),
      MONITOR, 'open', ctx, senders,
    )
    await notifyIncidentEvent(
      settings({
        notificationEmail: 'ops@example.com',
        slackWebhook: SLACK,
        emailOnOpen: false,
        emailOnResolve: false,
      }),
      MONITOR, 'resolve', ctx, senders,
    )
    expect(emailCalls).toHaveLength(0)
    expect(slackCalls).toHaveLength(2)
  })

  it('a reopen inside the cooldown sends nothing to Slack either', async () => {
    const { senders, slackCalls } = fakeSenders()
    const { attempted } = await notifyIncidentEvent(
      settings({ slackWebhook: SLACK }),
      MONITOR, 'reopen',
      { occurredAtIso: '2026-07-27T10:10:00.000Z', lastNotifiedAtIso: AT },
      senders,
    )
    expect(attempted).toBe(false)
    expect(slackCalls).toHaveLength(0)
  })

  const all = () =>
    settings({ notificationEmail: 'ops@example.com', discordWebhook: DISCORD, slackWebhook: SLACK })

  it('Slack throwing does not stop email or Discord, and is logged', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { senders, emailCalls, discordCalls, slackCalls } = fakeSenders({ slack: 'throw' })
    await expect(notifyIncidentEvent(all(), MONITOR, 'open', ctx, senders)).resolves.toEqual({
      attempted: true,
    })
    expect(emailCalls).toHaveLength(1)
    expect(discordCalls).toHaveLength(1)
    expect(slackCalls).toHaveLength(1)
    expect(loggedEvents(errorSpy).map((l) => l.event)).toEqual(['notifications.dispatch.slack_failed'])
  })

  it('Slack refusing the post is logged with its status line, never thrown', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { senders, emailCalls, discordCalls } = fakeSenders({ slack: 'reject' })
    await expect(notifyIncidentEvent(all(), MONITOR, 'open', ctx, senders)).resolves.toEqual({
      attempted: true,
    })
    expect(emailCalls).toHaveLength(1)
    expect(discordCalls).toHaveLength(1)
    const lines = loggedEvents(errorSpy)
    expect(lines).toHaveLength(1)
    expect(lines[0].event).toBe('notifications.dispatch.slack_rejected')
    expect(lines[0].detail?.reason).toBe('Slack returned HTTP 404')
  })

  it('Discord throwing does not stop Slack', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { senders, emailCalls, slackCalls } = fakeSenders({ discord: 'throw' })
    await notifyIncidentEvent(all(), MONITOR, 'open', ctx, senders)
    expect(emailCalls).toHaveLength(1)
    expect(slackCalls).toHaveLength(1)
    expect(loggedEvents(errorSpy).map((l) => l.event)).toEqual(['notifications.dispatch.discord_failed'])
  })

  it('Discord refusing the post does not stop Slack', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const { senders, slackCalls } = fakeSenders({ discord: 'reject' })
    await notifyIncidentEvent(all(), MONITOR, 'open', ctx, senders)
    expect(slackCalls).toHaveLength(1)
  })

  it('email throwing does not stop Slack', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { senders, discordCalls, slackCalls } = fakeSenders({ email: true })
    await notifyIncidentEvent(all(), MONITOR, 'open', ctx, senders)
    expect(discordCalls).toHaveLength(1)
    expect(slackCalls).toHaveLength(1)
    expect(loggedEvents(errorSpy).map((l) => l.event)).toEqual(['notifications.dispatch.email_failed'])
  })

  it('every channel failing at once still resolves, with one line each', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { senders } = fakeSenders({ email: true, discord: 'throw', slack: 'throw' })
    await expect(notifyIncidentEvent(all(), MONITOR, 'open', ctx, senders)).resolves.toEqual({
      attempted: true,
    })
    expect(loggedEvents(errorSpy).map((l) => l.event)).toEqual([
      'notifications.dispatch.email_failed',
      'notifications.dispatch.discord_failed',
      'notifications.dispatch.slack_failed',
    ])
  })

  it('no log line ever carries the address or the monitor', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    for (const mode of ['throw', 'reject'] as const) {
      const { senders } = fakeSenders({ slack: mode })
      await notifyIncidentEvent(all(), MONITOR, 'open', ctx, senders)
    }
    const written = errorSpy.mock.calls.map((call) => String(call[0])).join('\n')
    expect(written).not.toContain('hooks.slack.com')
    expect(written).not.toContain('Prod API')
    expect(written).not.toContain('api.example.com')
  })
})

describe('Slack in the certificate and cost fan outs', () => {
  const INFO = { daysLeft: 7, expiresAtIso: '2026-08-03T10:00:00.000Z', expired: false }
  const budget = buildBudgetAlert({
    subscriptionId: '0f8c1a2b-3c4d-4e6f-8a8b-9c0d1e2f7c41',
    month: 'December',
    monthToDate: 612.4,
    budget: 600,
    currency: 'USD',
    costsUrl: 'https://app.example.com/dashboard/costs',
  })
  const all = () =>
    settings({ notificationEmail: 'ops@example.com', discordWebhook: DISCORD, slackWebhook: SLACK })

  it('a certificate warning reaches Slack, whatever the email toggle says', async () => {
    const { senders, emailCalls, slackCalls } = fakeSenders()
    const { attempted } = await notifyCertExpiry(
      settings({ notificationEmail: 'ops@example.com', slackWebhook: SLACK, emailOnOpen: false }),
      MONITOR, INFO, senders,
    )
    expect(attempted).toBe(true)
    expect(emailCalls).toHaveLength(0)
    expect(slackCalls).toHaveLength(1)
    expect(slackCalls[0].message.text.split('\n')[0]).toBe('Certificate for Prod API expires in 7 days')
  })

  it('a certificate warning: Slack failing does not stop the others, and the reverse', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const slackDown = fakeSenders({ slack: 'throw' })
    await notifyCertExpiry(all(), MONITOR, INFO, slackDown.senders)
    expect(slackDown.emailCalls).toHaveLength(1)
    expect(slackDown.discordCalls).toHaveLength(1)

    const slackRefused = fakeSenders({ slack: 'reject' })
    await notifyCertExpiry(all(), MONITOR, INFO, slackRefused.senders)

    const othersDown = fakeSenders({ email: true, discord: 'throw' })
    await notifyCertExpiry(all(), MONITOR, INFO, othersDown.senders)
    expect(othersDown.slackCalls).toHaveLength(1)

    expect(loggedEvents(errorSpy).map((l) => l.event)).toEqual([
      'notifications.dispatch.cert_slack_failed',
      'notifications.dispatch.cert_slack_rejected',
      'notifications.dispatch.cert_email_failed',
      'notifications.dispatch.cert_discord_failed',
    ])
  })

  it('a cost alert reaches Slack with the words of the Discord card', async () => {
    const { senders, discordCalls, slackCalls } = fakeSenders()
    const { attempted } = await notifyCostAlert(
      settings({ discordWebhook: DISCORD, slackWebhook: SLACK, emailOnOpen: false }),
      budget, 'emailOnOpen', senders,
    )
    expect(attempted).toBe(true)
    expect(slackCalls).toHaveLength(1)
    expect(slackCalls[0].message).toEqual(slackMessageFromEmbed(budget.embed))
    expect(slackCalls[0].message.text.split('\n')[0]).toBe(discordCalls[0].title)
  })

  it('a cost alert with only Slack configured still counts as attempted', async () => {
    const { senders, slackCalls } = fakeSenders()
    const anomaly = buildAnomalyAlert({
      subscriptionId: '0f8c1a2b-3c4d-4e6f-8a8b-9c0d1e2f7c41',
      anomaly: { day: '2026-12-20', cost: 90, typical: 10, currency: 'USD', driver: null },
      costsUrl: 'https://app.example.com/dashboard/costs',
    })
    const { attempted } = await notifyCostAlert(
      settings({ slackWebhook: SLACK }), anomaly, 'emailOnOpen', senders,
    )
    expect(attempted).toBe(true)
    expect(slackCalls).toHaveLength(1)
  })

  it('a cost alert: Slack failing does not stop the others, and the reverse', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const slackDown = fakeSenders({ slack: 'throw' })
    await notifyCostAlert(all(), budget, 'always', slackDown.senders)
    expect(slackDown.emailCalls).toHaveLength(1)
    expect(slackDown.discordCalls).toHaveLength(1)

    const slackRefused = fakeSenders({ slack: 'reject' })
    await notifyCostAlert(all(), budget, 'always', slackRefused.senders)

    const othersDown = fakeSenders({ email: true, discord: 'reject' })
    await notifyCostAlert(all(), budget, 'always', othersDown.senders)
    expect(othersDown.slackCalls).toHaveLength(1)

    expect(loggedEvents(errorSpy).map((l) => l.event)).toEqual([
      'notifications.dispatch.cost_slack_failed',
      'notifications.dispatch.cost_slack_rejected',
      'notifications.dispatch.cost_email_failed',
      'notifications.dispatch.cost_discord_rejected',
    ])
  })
})

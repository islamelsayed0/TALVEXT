import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  DISCORD_DOWN_COLOR,
  DISCORD_RECOVERED_COLOR,
  buildDownEmbed,
  buildRecoveredEmbed,
  normalizeDiscordWebhookUrl,
} from '@/lib/notifications/discord'
import {
  buildDownEmail,
  buildRecoveredEmail,
  resetEmailLogGuards,
  sendAlertEmail,
} from '@/lib/notifications/email'
import {
  CHANNEL_TIMEOUT_MS,
  notifyCertExpiry,
  notifyCostAlert,
  notifyIncidentEvent,
  reopenInsideCooldown,
  type NotifyChannelSettings,
  type NotifySenders,
} from '@/lib/notifications/dispatch'

// Unit suite for the F10 notification modules. Everything here is pure or
// runs against injected fake senders; no network, no database, no real
// provider keys or webhook URLs anywhere.

const MONITOR = { name: 'Prod API', url: 'https://api.example.com/health' }
const WEBHOOK = 'https://discord.com/api/webhooks/123/fake-token'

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

function fakeSenders() {
  const emailCalls: { to: string; subject: string; text: string }[] = []
  const discordCalls: { webhookUrl: string; title: string }[] = []
  const senders: NotifySenders = {
    sendEmail: async (input) => {
      emailCalls.push(input)
    },
    postDiscord: async (webhookUrl, embed) => {
      discordCalls.push({ webhookUrl, title: embed.title })
      return { ok: true }
    },
    // Slack has its own suite in tests/slack.test.ts; here it is a stand in.
    postSlack: async () => ({ ok: true }),
  }
  return { senders, emailCalls, discordCalls }
}

describe('normalizeDiscordWebhookUrl', () => {
  it('accepts a discord.com webhook URL', () => {
    expect(normalizeDiscordWebhookUrl(WEBHOOK)).toBe(WEBHOOK)
  })

  it('accepts discordapp.com and trims whitespace', () => {
    expect(
      normalizeDiscordWebhookUrl('  https://discordapp.com/api/webhooks/1/t  '),
    ).toBe('https://discordapp.com/api/webhooks/1/t')
  })

  it('refuses the wrong host', () => {
    expect(
      normalizeDiscordWebhookUrl('https://evil.com/api/webhooks/123/fake'),
    ).toBeNull()
    expect(
      normalizeDiscordWebhookUrl('https://discord.com.evil.com/api/webhooks/1/t'),
    ).toBeNull()
  })

  it('refuses http', () => {
    expect(
      normalizeDiscordWebhookUrl('http://discord.com/api/webhooks/123/fake'),
    ).toBeNull()
  })

  it('refuses the wrong path', () => {
    expect(normalizeDiscordWebhookUrl('https://discord.com/api/other/123')).toBeNull()
  })

  it('refuses garbage and empty input', () => {
    expect(normalizeDiscordWebhookUrl('not a url')).toBeNull()
    expect(normalizeDiscordWebhookUrl('')).toBeNull()
    expect(normalizeDiscordWebhookUrl('   ')).toBeNull()
  })
})

describe('builders carry Talvext copy and design system colors', () => {
  it('subjects are the F10 contract', () => {
    expect(
      buildDownEmail({ monitorName: 'X', monitorUrl: 'u', occurredAtIso: '2026-07-27T10:00:00.000Z', reopened: false }).subject,
    ).toBe('[Talvext] X is down')
    expect(
      buildRecoveredEmail({ monitorName: 'X', monitorUrl: 'u', occurredAtIso: '2026-07-27T10:00:00.000Z' }).subject,
    ).toBe('[Talvext] X recovered')
  })

  it('embed colors are the status tokens, not the NetPulse palette', () => {
    expect(DISCORD_DOWN_COLOR).toBe(0xf87171)
    expect(DISCORD_RECOVERED_COLOR).toBe(0x4ade80)
    expect(
      buildDownEmbed({ monitorName: 'X', monitorUrl: 'u', occurredAtIso: '2026-07-27T10:00:00.000Z', reopened: false }).color,
    ).toBe(DISCORD_DOWN_COLOR)
    expect(
      buildRecoveredEmbed({ monitorName: 'X', monitorUrl: 'u', occurredAtIso: '2026-07-27T10:00:00.000Z' }).color,
    ).toBe(DISCORD_RECOVERED_COLOR)
  })
})

describe('dispatch fans out by configuration', () => {
  const ctx = { occurredAtIso: '2026-07-27T10:00:00.000Z', lastNotifiedAtIso: null }

  it('email only: sends email, never touches Discord', async () => {
    const { senders, emailCalls, discordCalls } = fakeSenders()
    const { attempted } = await notifyIncidentEvent(
      settings({ notificationEmail: 'ops@example.com' }),
      MONITOR, 'open', ctx, senders,
    )
    expect(attempted).toBe(true)
    expect(emailCalls).toHaveLength(1)
    expect(emailCalls[0].to).toBe('ops@example.com')
    expect(emailCalls[0].subject).toBe('[Talvext] Prod API is down')
    expect(discordCalls).toHaveLength(0)
  })

  it('discord only: posts the embed, never emails', async () => {
    const { senders, emailCalls, discordCalls } = fakeSenders()
    const { attempted } = await notifyIncidentEvent(
      settings({ discordWebhook: WEBHOOK }),
      MONITOR, 'resolve', ctx, senders,
    )
    expect(attempted).toBe(true)
    expect(discordCalls).toHaveLength(1)
    expect(discordCalls[0].webhookUrl).toBe(WEBHOOK)
    expect(discordCalls[0].title).toBe('Prod API recovered')
    expect(emailCalls).toHaveLength(0)
  })

  it('both configured: both fire', async () => {
    const { senders, emailCalls, discordCalls } = fakeSenders()
    await notifyIncidentEvent(
      settings({ notificationEmail: 'ops@example.com', discordWebhook: WEBHOOK }),
      MONITOR, 'open', ctx, senders,
    )
    expect(emailCalls).toHaveLength(1)
    expect(discordCalls).toHaveLength(1)
  })

  it('neither configured: nothing fires and nothing is attempted', async () => {
    const { senders, emailCalls, discordCalls } = fakeSenders()
    const { attempted } = await notifyIncidentEvent(settings(), MONITOR, 'open', ctx, senders)
    expect(attempted).toBe(false)
    expect(emailCalls).toHaveLength(0)
    expect(discordCalls).toHaveLength(0)
  })

  it('email_on_open off suppresses the open email but not Discord', async () => {
    const { senders, emailCalls, discordCalls } = fakeSenders()
    const { attempted } = await notifyIncidentEvent(
      settings({
        notificationEmail: 'ops@example.com',
        discordWebhook: WEBHOOK,
        emailOnOpen: false,
      }),
      MONITOR, 'open', ctx, senders,
    )
    expect(attempted).toBe(true)
    expect(emailCalls).toHaveLength(0)
    expect(discordCalls).toHaveLength(1)
  })

  it('email_on_resolve off suppresses the resolve email but not Discord', async () => {
    const { senders, emailCalls, discordCalls } = fakeSenders()
    await notifyIncidentEvent(
      settings({
        notificationEmail: 'ops@example.com',
        discordWebhook: WEBHOOK,
        emailOnResolve: false,
      }),
      MONITOR, 'resolve', ctx, senders,
    )
    expect(emailCalls).toHaveLength(0)
    expect(discordCalls).toHaveLength(1)
  })

  it('a reopen email is gated by email_on_open and says the incident reopened', async () => {
    const { senders, emailCalls } = fakeSenders()
    await notifyIncidentEvent(
      settings({ notificationEmail: 'ops@example.com' }),
      MONITOR, 'reopen', ctx, senders,
    )
    expect(emailCalls).toHaveLength(1)
    expect(emailCalls[0].text).toContain('reopened')
  })

  it('a provider throw is swallowed and logged; the other channel still fires', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const discordCalls: string[] = []
    const senders: NotifySenders = {
      sendEmail: async () => {
        throw new Error('provider exploded')
      },
      postDiscord: async (_url, embed) => {
        discordCalls.push(embed.title)
        return { ok: true }
      },
      postSlack: async () => ({ ok: true }),
    }
    await expect(
      notifyIncidentEvent(
        settings({ notificationEmail: 'ops@example.com', discordWebhook: WEBHOOK }),
        MONITOR, 'open', ctx, senders,
      ),
    ).resolves.toEqual({ attempted: true })
    expect(discordCalls).toHaveLength(1)
    expect(errorSpy).toHaveBeenCalled()
    errorSpy.mockRestore()
  })

  it('a Discord ok false result is logged, never thrown', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const senders: NotifySenders = {
      sendEmail: async () => {},
      postDiscord: async () => ({ ok: false, error: 'Discord returned HTTP 429' }),
      postSlack: async () => ({ ok: true }),
    }
    await expect(
      notifyIncidentEvent(settings({ discordWebhook: WEBHOOK }), MONITOR, 'open', ctx, senders),
    ).resolves.toEqual({ attempted: true })
    // Logging is one line of JSON now (src/lib/log.ts), so the assertion is on
    // the event name and the carried reason rather than a formatted sentence.
    const line = JSON.parse(String(errorSpy.mock.calls[0][0]))
    expect(line.event).toBe('notifications.dispatch.discord_rejected')
    expect(line.detail.reason).toBe('Discord returned HTTP 429')
    errorSpy.mockRestore()
  })
})

describe('no channel can hold the caller', () => {
  const SLACK = 'https://hooks.slack.com/services/T000/B000/fake'
  const all = settings({
    notificationEmail: 'ops@example.com',
    discordWebhook: WEBHOOK,
    slackWebhook: SLACK,
  })
  const ctx = { occurredAtIso: '2026-07-27T10:00:00.000Z', lastNotifiedAtIso: null }
  const never = <T,>() => new Promise<T>(() => {})
  const after = <T,>(ms: number, value: T) =>
    new Promise<T>((resolve) => setTimeout(() => resolve(value), ms))

  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(0)
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  /** Runs one fan out and reports the fake time at which it came back. */
  async function timeOf(run: Promise<{ attempted: boolean }>): Promise<number> {
    let doneAt = -1
    void run.then(() => {
      doneAt = Date.now()
    })
    await vi.advanceTimersByTimeAsync(120_000)
    return doneAt
  }

  it('sends the channels at the same time: one message costs the slowest, not the sum', async () => {
    const startedAt: Record<string, number> = {}
    const senders: NotifySenders = {
      sendEmail: async () => {
        startedAt.email = Date.now()
        await after(3_000, undefined)
      },
      postDiscord: async () => {
        startedAt.discord = Date.now()
        return after(4_000, { ok: true as const })
      },
      postSlack: async () => {
        startedAt.slack = Date.now()
        return after(2_000, { ok: true as const })
      },
    }

    const doneAt = await timeOf(notifyIncidentEvent(all, MONITOR, 'open', ctx, senders))

    expect(startedAt).toEqual({ email: 0, discord: 0, slack: 0 })
    // One after another this was 9,000.
    expect(doneAt).toBe(4_000)
  })

  it('comes back at the ceiling when every channel hangs for good, and says which', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const senders: NotifySenders = {
      sendEmail: () => never(),
      postDiscord: () => never(),
      postSlack: () => never(),
    }

    const run = notifyIncidentEvent(all, MONITOR, 'open', ctx, senders)
    await expect(timeOf(run)).resolves.toBe(CHANNEL_TIMEOUT_MS)
    await expect(run).resolves.toEqual({ attempted: true })

    const lines = errorSpy.mock.calls.map((call) => JSON.parse(String(call[0])))
    expect(lines.map((l) => [l.event, l.detail.channel]).sort()).toEqual([
      ['notifications.dispatch.channel_timed_out', 'discord'],
      ['notifications.dispatch.channel_timed_out', 'email'],
      ['notifications.dispatch.channel_timed_out', 'slack'],
    ])
    // The line names a channel and nothing about the tenant.
    const printed = errorSpy.mock.calls.map((call) => String(call[0])).join('\n')
    for (const secret of ['ops@example.com', WEBHOOK, SLACK, MONITOR.url, MONITOR.name]) {
      expect(printed).not.toContain(secret)
    }
  })

  it('a channel that hangs does not delay or stop the ones that answer', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const answered: string[] = []
    const senders: NotifySenders = {
      sendEmail: () => never(),
      postDiscord: async () => {
        answered.push(`discord @${Date.now()}`)
        return { ok: true }
      },
      postSlack: async () => {
        answered.push(`slack @${Date.now()}`)
        return { ok: true }
      },
    }

    await timeOf(notifyIncidentEvent(all, MONITOR, 'resolve', ctx, senders))

    expect(answered).toEqual(['discord @0', 'slack @0'])
    expect(errorSpy).toHaveBeenCalledTimes(1)
  })

  it('the certificate and cost fan outs are held to the same ceiling', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const senders: NotifySenders = {
      sendEmail: () => never(),
      postDiscord: () => never(),
      postSlack: () => never(),
    }

    await expect(
      timeOf(
        notifyCertExpiry(
          all,
          MONITOR,
          { daysLeft: 7, expiresAtIso: '2026-08-03T10:00:00.000Z', expired: false },
          senders,
        ),
      ),
    ).resolves.toBe(CHANNEL_TIMEOUT_MS)

    vi.setSystemTime(0)
    await expect(
      timeOf(
        notifyCostAlert(
          all,
          {
            email: { subject: 'Budget', text: 'Budget passed.' },
            embed: buildDownEmbed({
              monitorName: 'x',
              monitorUrl: 'https://example.com',
              occurredAtIso: '2026-07-27T10:00:00.000Z',
              reopened: false,
            }),
          },
          'always',
          senders,
        ),
      ),
    ).resolves.toBe(CHANNEL_TIMEOUT_MS)
  })
})

describe('the reopen cooldown', () => {
  const base = '2026-07-27T10:00:00.000Z'
  const tenMinutesLater = '2026-07-27T10:10:00.000Z'
  const twoHoursLater = '2026-07-27T12:00:00.000Z'

  it('a reopen inside the window sends nothing on any channel', async () => {
    const { senders, emailCalls, discordCalls } = fakeSenders()
    const { attempted } = await notifyIncidentEvent(
      settings({ notificationEmail: 'ops@example.com', discordWebhook: WEBHOOK }),
      MONITOR, 'reopen',
      { occurredAtIso: tenMinutesLater, lastNotifiedAtIso: base },
      senders,
    )
    expect(attempted).toBe(false)
    expect(emailCalls).toHaveLength(0)
    expect(discordCalls).toHaveLength(0)
  })

  it('a reopen outside the window sends', async () => {
    const { senders, discordCalls } = fakeSenders()
    const { attempted } = await notifyIncidentEvent(
      settings({ discordWebhook: WEBHOOK }),
      MONITOR, 'reopen',
      { occurredAtIso: twoHoursLater, lastNotifiedAtIso: base },
      senders,
    )
    expect(attempted).toBe(true)
    expect(discordCalls).toHaveLength(1)
  })

  it('a reopen with no prior notification sends', () => {
    expect(
      reopenInsideCooldown('reopen', { occurredAtIso: tenMinutesLater, lastNotifiedAtIso: null }, 30),
    ).toBe(false)
  })

  it('open and resolve ignore the window entirely', async () => {
    const { senders, discordCalls } = fakeSenders()
    const inWindow = { occurredAtIso: tenMinutesLater, lastNotifiedAtIso: base }
    await notifyIncidentEvent(settings({ discordWebhook: WEBHOOK }), MONITOR, 'open', inWindow, senders)
    await notifyIncidentEvent(settings({ discordWebhook: WEBHOOK }), MONITOR, 'resolve', inWindow, senders)
    expect(discordCalls).toHaveLength(2)
    expect(reopenInsideCooldown('open', inWindow, 30)).toBe(false)
    expect(reopenInsideCooldown('resolve', inWindow, 30)).toBe(false)
  })

  it('a zero cooldown never suppresses', () => {
    expect(
      reopenInsideCooldown('reopen', { occurredAtIso: base, lastNotifiedAtIso: base }, 0),
    ).toBe(false)
  })
})

describe('email degrades gracefully without Resend configuration', () => {
  beforeEach(() => {
    resetEmailLogGuards()
    vi.stubEnv('RESEND_API_KEY', '')
    vi.stubEnv('RESEND_FROM', '')
  })
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('skips silently and logs the missing key exactly once', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    await sendAlertEmail({ to: 'ops@example.com', subject: 's', text: 't' })
    await sendAlertEmail({ to: 'ops@example.com', subject: 's', text: 't' })
    expect(errorSpy).toHaveBeenCalledTimes(1)
    const line = JSON.parse(String(errorSpy.mock.calls[0][0]))
    expect(line.event).toBe('notifications.email.not_configured')
    expect(line.detail.variable).toBe('RESEND_API_KEY')
    errorSpy.mockRestore()
  })

  it('logs the missing From exactly once when only the key is set', async () => {
    vi.stubEnv('RESEND_API_KEY', 're_fake_key_for_tests') // gitleaks:allow
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    await sendAlertEmail({ to: 'ops@example.com', subject: 's', text: 't' })
    await sendAlertEmail({ to: 'ops@example.com', subject: 's', text: 't' })
    expect(errorSpy).toHaveBeenCalledTimes(1)
    const line = JSON.parse(String(errorSpy.mock.calls[0][0]))
    expect(line.event).toBe('notifications.email.not_configured')
    expect(line.detail.variable).toBe('RESEND_FROM')
    errorSpy.mockRestore()
  })
})

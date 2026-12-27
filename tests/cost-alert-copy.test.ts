import { describe, expect, it } from 'vitest'

import {
  buildAnomalyAlert,
  buildBudgetAlert,
  buildCredentialExpiryAlert,
} from '@/lib/notifications/cost-alerts'
import { DISCORD_CERT_WARNING_COLOR, DISCORD_DOWN_COLOR } from '@/lib/notifications/discord'
import {
  notifyCostAlert,
  type NotifyChannelSettings,
  type NotifySenders,
} from '@/lib/notifications/dispatch'

// The words of the cloud cost alerts and their fan out. Pure builders and
// injected fake senders; no network anywhere.

const SUB = '0f8c1a2b-3c4d-4e6f-8a8b-9c0d1e2f7c41'
const URL = 'https://app.example.com/dashboard/costs'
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
  const emails: { to: string; subject: string; text: string }[] = []
  const posts: { webhookUrl: string; title: string }[] = []
  const senders: NotifySenders = {
    sendEmail: async (input) => {
      emails.push(input)
    },
    postDiscord: async (webhookUrl, embed) => {
      posts.push({ webhookUrl, title: embed.title })
      return { ok: true }
    },
    // Slack has its own suite in tests/slack.test.ts; here it is a stand in.
    postSlack: async () => ({ ok: true }),
  }
  return { emails, posts, senders }
}

const budget = buildBudgetAlert({
  subscriptionId: SUB,
  month: 'December',
  monthToDate: 612.4,
  budget: 600,
  currency: 'USD',
  costsUrl: URL,
})
const soon = buildCredentialExpiryAlert({
  subscriptionId: SUB,
  threshold: '14d',
  daysLeft: 14,
  expiresAtIso: '2027-12-03T00:00:00.000Z',
  costsUrl: URL,
})
const gone = buildCredentialExpiryAlert({
  subscriptionId: SUB,
  threshold: 'expired',
  daysLeft: -2,
  expiresAtIso: '2027-12-03T00:00:00.000Z',
  costsUrl: URL,
})
const unusual = buildAnomalyAlert({
  subscriptionId: SUB,
  anomaly: { day: '2026-12-11', cost: 48.09, typical: 25.1, currency: 'USD', driver: 'Virtual Machines' },
  costsUrl: URL,
})
const ALL = [budget, soon, gone, unusual]

describe('the budget alert', () => {
  it('says what was spent, what the budget is, and that it is the only one this month', () => {
    expect(budget.email.subject).toBe('[Talvext] Azure spend passed the December budget')
    expect(budget.email.text).toContain('Azure has cost $612.40 so far in December.')
    expect(budget.email.text).toContain('The budget you set is $600.00.')
    expect(budget.email.text).toContain('This is the only budget email for December.')
    expect(budget.embed.color).toBe(DISCORD_CERT_WARNING_COLOR)
  })
})

describe('the password expiry alert', () => {
  it('names the date as it was entered, and how long is left', () => {
    expect(soon.email.subject).toBe('[Talvext] The Azure password expires in 14 days')
    expect(soon.email.text).toContain('expires on Dec 3, 2027')
    expect(soon.embed.color).toBe(DISCORD_CERT_WARNING_COLOR)
  })

  it('says one day, not zero days or one days', () => {
    const tomorrow = buildCredentialExpiryAlert({
      subscriptionId: SUB,
      threshold: '3d',
      daysLeft: 1,
      expiresAtIso: '2027-12-03T00:00:00.000Z',
      costsUrl: URL,
    })
    expect(tomorrow.email.subject).toBe('[Talvext] The Azure password expires in 1 day')
  })

  it('switches to the past once it is gone, and to the down color', () => {
    expect(gone.email.subject).toBe('[Talvext] The Azure password has expired')
    expect(gone.email.text).toContain('expired on Dec 3, 2027')
    expect(gone.email.text).toContain('have stopped updating')
    expect(gone.embed.color).toBe(DISCORD_DOWN_COLOR)
  })
})

describe('the unusual day alert', () => {
  it('gives the day, its cost, a typical day and the service behind it', () => {
    expect(unusual.email.subject).toBe('[Talvext] An unusual day of Azure spend: Dec 11')
    expect(unusual.email.text).toContain(
      'Azure cost $48.09 on Dec 11. A typical day in the two weeks before was $25.10.',
    )
    expect(unusual.email.text).toContain('Most of the rise came from Virtual Machines.')
  })

  it('leaves the driver sentence out when no one service explains it', () => {
    const plain = buildAnomalyAlert({
      subscriptionId: SUB,
      anomaly: { day: '2026-12-11', cost: 48.09, typical: 25.1, currency: 'USD', driver: null },
      costsUrl: URL,
    })
    expect(plain.email.text).not.toContain('Most of the rise')
    expect(plain.embed.description).not.toContain('undefined')
  })
})

describe('every cost alert', () => {
  it('names the subscription by its last four characters, never the whole id', () => {
    for (const m of ALL) {
      const all = `${m.email.subject}\n${m.email.text}\n${JSON.stringify(m.embed)}`
      expect(all).toContain('Subscription ending 7c41')
      expect(all).not.toContain(SUB)
    }
  })

  it('links to the cloud costs page', () => {
    for (const m of ALL) expect(m.email.text).toContain(URL)
  })

  it('has no hyphenated word in its copy', () => {
    for (const m of ALL) {
      const copy = `${m.email.subject}\n${m.email.text}\n${m.embed.title}\n${m.embed.description}`
        .replace(URL, '')
      expect(copy).not.toMatch(/[A-Za-z]-[A-Za-z]/)
    }
  })
})

describe('notifyCostAlert', () => {
  it('sends a budget alert to the notification email even when problem emails are off', async () => {
    const { emails, senders } = fakeSenders()
    const out = await notifyCostAlert(
      settings({ notificationEmail: 'it@example.com', emailOnOpen: false }),
      budget,
      'always',
      senders,
    )
    expect(out.attempted).toBe(true)
    expect(emails).toEqual([{ to: 'it@example.com', ...budget.email }])
  })

  it('holds a warning back when problem emails are off', async () => {
    const { emails, senders } = fakeSenders()
    const out = await notifyCostAlert(
      settings({ notificationEmail: 'it@example.com', emailOnOpen: false }),
      unusual,
      'emailOnOpen',
      senders,
    )
    expect(out.attempted).toBe(false)
    expect(emails).toEqual([])
  })

  it('posts to Discord whenever a webhook is set, whatever the email toggle says', async () => {
    const { emails, posts, senders } = fakeSenders()
    await notifyCostAlert(
      settings({ discordWebhook: WEBHOOK, emailOnOpen: false }),
      soon,
      'emailOnOpen',
      senders,
    )
    expect(emails).toEqual([])
    expect(posts).toEqual([{ webhookUrl: WEBHOOK, title: soon.embed.title }])
  })

  it('attempts nothing with nowhere to send', async () => {
    const { emails, posts, senders } = fakeSenders()
    const out = await notifyCostAlert(settings(), budget, 'always', senders)
    expect(out.attempted).toBe(false)
    expect(emails.length + posts.length).toBe(0)
  })

  it('never throws when a channel does', async () => {
    const senders: NotifySenders = {
      sendEmail: async () => {
        throw new Error('boom')
      },
      postDiscord: async () => {
        throw new Error('boom')
      },
      postSlack: async () => {
        throw new Error('boom')
      },
    }
    await expect(
      notifyCostAlert(
        settings({
          notificationEmail: 'it@example.com',
          discordWebhook: WEBHOOK,
          slackWebhook: 'https://hooks.slack.com/services/T000/B000/fake',
        }),
        budget,
        'always',
        senders,
      ),
    ).resolves.toEqual({ attempted: true })
  })
})

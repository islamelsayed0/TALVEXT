import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * The Slack field on Settings, Notifications: saving it, clearing it, a bad
 * address refused in words, and the "send a test" button.
 *
 * The database is a recording stand in and the network is a stubbed fetch.
 * What the real database allows and refuses is proven against a real
 * Postgres in tests/isolation/notification-settings-isolation.test.ts. The
 * addresses are shaped like Slack's and deliberately too short to be real.
 */

const PAGE = '/dashboard/settings/notifications'
const SLACK = 'https://hooks.slack.com/services/T000/B000/fake'
const DISCORD = 'https://discord.com/api/webhooks/123/fake-token'

type Call = { table: string; op: 'select' | 'insert' | 'update'; payload?: Record<string, unknown> }

const h = vi.hoisted(() => ({
  calls: [] as Call[],
  /** The saved settings row, or null before the first save. */
  row: null as Record<string, unknown> | null,
  isAdmin: true,
}))

/** next/navigation's redirect throws to stop the action; so does this one. */
class Redirected extends Error {
  constructor(public readonly url: string) {
    super(`redirect to ${url}`)
  }
}

vi.mock('next/navigation', () => ({
  redirect: (url: string) => {
    throw new Redirected(url)
  },
}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@clerk/nextjs/server', () => ({
  auth: vi.fn(async () => ({ userId: 'user_admin', orgId: 'org_test' })),
}))
vi.mock('@/lib/auth/org-viewer', () => ({
  getActiveOrgViewer: vi.fn(async () => ({ userId: 'user_admin', isAdmin: h.isAdmin })),
}))
vi.mock('@/lib/billing/entitlements', () => ({ getEntitlements: vi.fn(async () => null) }))
vi.mock('@/lib/db/client', () => ({
  createOrgScopedClient: async () => ({
    orgId: 'org_test',
    client: {
      from(table: string) {
        const call: Call = { table, op: 'select' }
        h.calls.push(call)
        const b = {
          select: () => b,
          insert(payload: Record<string, unknown>) {
            call.op = 'insert'
            call.payload = payload
            return b
          },
          update(payload: Record<string, unknown>) {
            call.op = 'update'
            call.payload = payload
            return b
          },
          eq: () => b,
          maybeSingle: async () =>
            table === 'organizations'
              ? { data: { id: 'org-uuid' }, error: null }
              : { data: h.row, error: null },
          then: (resolve: (v: unknown) => unknown) =>
            Promise.resolve({ data: null, error: null }).then(resolve),
        }
        return b
      },
    },
  }),
}))

import {
  saveNotificationSettingsAction,
  sendTestNotificationAction,
} from '@/app/dashboard/settings/notifications/actions'

function form(fields: Record<string, string>): FormData {
  const data = new FormData()
  for (const [name, value] of Object.entries({
    notification_email: '',
    discord_webhook: '',
    slack_webhook: '',
    alert_cooldown_minutes: '30',
    ...fields,
  })) {
    data.set(name, value)
  }
  return data
}

/** Runs an action to its redirect and returns where it sent the browser. */
async function redirectOf(run: Promise<void>): Promise<URL> {
  try {
    await run
  } catch (err) {
    if (err instanceof Redirected) return new URL(err.url, 'https://app.example.com')
    throw err
  }
  throw new Error('the action did not redirect')
}

const writes = () =>
  h.calls.filter((c) => c.table === 'org_notification_settings' && c.op !== 'select')

beforeEach(() => {
  h.calls.length = 0
  h.row = null
  h.isAdmin = true
  vi.unstubAllGlobals()
})

describe('saving the Slack address', () => {
  it('saves a valid address on the first save, as an insert', async () => {
    const to = await redirectOf(saveNotificationSettingsAction(form({ slack_webhook: SLACK })))
    expect(to.pathname + to.search).toBe(`${PAGE}?saved=1`)
    expect(writes()).toHaveLength(1)
    expect(writes()[0].op).toBe('insert')
    expect(writes()[0].payload).toMatchObject({ org_id: 'org-uuid', slack_webhook: SLACK })
  })

  it('saves over an existing row as an update, normalized', async () => {
    h.row = { org_id: 'org-uuid' }
    await redirectOf(
      saveNotificationSettingsAction(
        form({ slack_webhook: `  https://HOOKS.SLACK.COM/services/T000/B000/fake?x=1  ` }),
      ),
    )
    expect(writes()).toHaveLength(1)
    expect(writes()[0].op).toBe('update')
    expect(writes()[0].payload).toMatchObject({ slack_webhook: SLACK })
    // The identity is fixed at birth and is never part of an update.
    expect(writes()[0].payload).not.toHaveProperty('org_id')
  })

  it('clears the channel when the field is left empty', async () => {
    h.row = { org_id: 'org-uuid' }
    await redirectOf(saveNotificationSettingsAction(form({ slack_webhook: '   ' })))
    expect(writes()[0].payload).toMatchObject({ slack_webhook: null })
  })

  it('saves Slack and Discord side by side, each in its own column', async () => {
    await redirectOf(
      saveNotificationSettingsAction(form({ slack_webhook: SLACK, discord_webhook: DISCORD })),
    )
    expect(writes()[0].payload).toMatchObject({
      slack_webhook: SLACK,
      discord_webhook: DISCORD,
    })
  })

  it.each([
    ['http', 'http://hooks.slack.com/services/T000/B000/fake'],
    ['another host', 'https://example.com/services/T000/B000/fake'],
    ['a lookalike host', 'https://hooks.slack.com.evil.example/services/T000/B000/fake'],
    ['credentials', 'https://user:secret@hooks.slack.com/services/T000/B000/fake'],
    ['an internal address', 'http://169.254.169.254/latest/meta-data/'],
    ['localhost', 'https://localhost/services/T000/B000/fake'],
    ['a Discord address in the Slack field', DISCORD],
    ['not an address', 'slack please'],
  ])('refuses %s in words and writes nothing', async (_label, address) => {
    h.row = { org_id: 'org-uuid' }
    const to = await redirectOf(
      saveNotificationSettingsAction(form({ slack_webhook: address, discord_webhook: DISCORD })),
    )
    expect(to.pathname).toBe(PAGE)
    expect(to.searchParams.get('saved')).toBeNull()
    const message = to.searchParams.get('error')
    expect(message).toBe(
      'That is not a Slack webhook URL. Paste the https://hooks.slack.com/services/… address from your Slack app settings.',
    )
    // The refusal is whole: a good Discord address beside it is not saved either.
    expect(writes()).toHaveLength(0)
    expect(h.calls).toHaveLength(0)
  })

  it('explains the refusal without a hyphen and without echoing what was typed', async () => {
    const typed = 'https://evil.example/services/T000/B000/typed-by-user'
    const to = await redirectOf(saveNotificationSettingsAction(form({ slack_webhook: typed })))
    const message = to.searchParams.get('error') ?? ''
    expect(message).not.toContain('-')
    expect(to.search).not.toContain('evil.example')
    expect(to.search).not.toContain('typed-by-user')
  })

  it('does nothing for someone who is not an admin', async () => {
    h.isAdmin = false
    const to = await redirectOf(saveNotificationSettingsAction(form({ slack_webhook: SLACK })))
    expect(to.pathname + to.search).toBe(PAGE)
    expect(h.calls).toHaveLength(0)
  })
})

describe('send a test', () => {
  const okFetch = () => vi.fn(async () => new Response('ok', { status: 200 }))

  it('posts the test message to the saved Slack address and says it was sent', async () => {
    h.row = { notification_email: null, discord_webhook: null, slack_webhook: SLACK }
    const fetchMock = okFetch()
    vi.stubGlobal('fetch', fetchMock)
    const to = await redirectOf(sendTestNotificationAction())
    expect(to.searchParams.get('tested')).toBe('Slack: sent')
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe(SLACK)
    const body = JSON.parse(String(init.body))
    expect(body.text).toContain('Talvext test notification')
    expect(body.text).toContain('not a real incident')
  })

  it('reports a refusal by Slack in words', async () => {
    h.row = { notification_email: null, discord_webhook: null, slack_webhook: SLACK }
    vi.stubGlobal('fetch', vi.fn(async () => new Response('no_service', { status: 404 })))
    const to = await redirectOf(sendTestNotificationAction())
    expect(to.searchParams.get('tested')).toBe('Slack: Slack returned HTTP 404')
  })

  it('tests Discord and Slack independently: one failing does not hide the other', async () => {
    h.row = { notification_email: null, discord_webhook: DISCORD, slack_webhook: SLACK }
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) =>
        String(url).includes('hooks.slack.com')
          ? new Response('gone', { status: 410 })
          : new Response(null, { status: 204 }),
      ),
    )
    const slackDown = await redirectOf(sendTestNotificationAction())
    expect(slackDown.searchParams.get('tested')).toBe(
      'Discord: sent · Slack: Slack returned HTTP 410',
    )

    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (String(url).includes('discord.com')) throw new TypeError('fetch failed')
        return new Response('ok', { status: 200 })
      }),
    )
    const discordDown = await redirectOf(sendTestNotificationAction())
    expect(discordDown.searchParams.get('tested')).toBe(
      'Discord: Discord webhook request failed · Slack: sent',
    )
  })

  it('never carries the address back to the browser', async () => {
    h.row = { notification_email: null, discord_webhook: null, slack_webhook: SLACK }
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new Error(`could not reach ${SLACK}`)
      }),
    )
    const to = await redirectOf(sendTestNotificationAction())
    expect(to.searchParams.get('tested')).toBe('Slack: Slack webhook request failed')
    expect(to.search).not.toContain('hooks.slack.com')
    expect(decodeURIComponent(to.search)).not.toContain('T000')
  })

  it('makes no request when a saved address is not Slack', async () => {
    // A row that reached the database some other way. The sender checks again.
    h.row = {
      notification_email: null,
      discord_webhook: null,
      slack_webhook: 'http://169.254.169.254/latest/meta-data/',
    }
    const fetchMock = okFetch()
    vi.stubGlobal('fetch', fetchMock)
    const to = await redirectOf(sendTestNotificationAction())
    expect(fetchMock).not.toHaveBeenCalled()
    expect(to.searchParams.get('tested')).toBe('Slack: Slack webhook address is not valid')
  })

  it('says to add a channel when nothing is saved', async () => {
    const fetchMock = okFetch()
    vi.stubGlobal('fetch', fetchMock)
    const to = await redirectOf(sendTestNotificationAction())
    expect(to.searchParams.get('tested')).toBe('none')
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('sends nothing for someone who is not an admin', async () => {
    h.isAdmin = false
    h.row = { notification_email: null, discord_webhook: null, slack_webhook: SLACK }
    const fetchMock = okFetch()
    vi.stubGlobal('fetch', fetchMock)
    const to = await redirectOf(sendTestNotificationAction())
    expect(to.pathname + to.search).toBe(PAGE)
    expect(fetchMock).not.toHaveBeenCalled()
  })
})

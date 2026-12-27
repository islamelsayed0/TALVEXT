import { beforeEach, describe, expect, it, vi } from 'vitest'

import { PRIVACY } from '@/app/(legal)/_content/privacy'
import { draftEscalation, draftProvider } from '@/lib/chat/escalation'

/**
 * Which provider drafts a ticket from a conversation.
 *
 * The privacy policy tells a reader where their conversation goes when they
 * send it to their IT team. The draft used to go to the first provider the
 * organization had a key for, in alphabetical order, which could be a company
 * that had never answered in the conversation. It now goes to the provider
 * that gave the latest answer, or to none. These tests hold the choice, the
 * whole path with two providers configured, and the sentence.
 */

const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  createOrgScopedClient: vi.fn(),
  readProviderKey: vi.fn(),
  generateReply: vi.fn(),
  checkChatRateLimit: vi.fn(),
}))

vi.mock('@clerk/nextjs/server', () => ({ auth: mocks.auth }))
vi.mock('@/lib/db/client', () => ({ createOrgScopedClient: mocks.createOrgScopedClient }))
vi.mock('@/lib/chat/key-vault', () => ({ readProviderKey: mocks.readProviderKey }))
vi.mock('@/lib/chat/providers', () => ({ generateReply: mocks.generateReply }))
vi.mock('@/lib/chat/rate-limit', () => ({ checkChatRateLimit: mocks.checkChatRateLimit }))

const user = { role: 'user', provider: null }
const answer = (provider: string | null) => ({ role: 'assistant', provider })

describe('draftProvider', () => {
  it('picks the provider that answered, not the first on the list', () => {
    expect(
      draftProvider([user, answer('openai')], ['anthropic', 'google', 'openai']),
    ).toBe('openai')
  })

  it('follows the latest answer when the conversation changed provider', () => {
    expect(
      draftProvider(
        [user, answer('anthropic'), user, answer('google')],
        ['anthropic', 'google'],
      ),
    ).toBe('google')
  })

  it('ignores what a user message carries and reads the answers only', () => {
    expect(
      draftProvider(
        [answer('anthropic'), { role: 'user', provider: 'openai' }],
        ['anthropic', 'openai'],
      ),
    ).toBe('anthropic')
  })

  it('picks none when the provider that answered has no key now, and never another one', () => {
    // An answer under the Talvext account, or under a key since removed.
    expect(draftProvider([user, answer('openai')], ['anthropic', 'google'])).toBeNull()
    expect(draftProvider([user, answer('not-a-provider')], ['anthropic'])).toBeNull()
  })

  it('picks none when nothing has answered yet, or no key is held', () => {
    expect(draftProvider([user], ['google', 'openai'])).toBeNull()
    expect(draftProvider([], ['google'])).toBeNull()
    expect(draftProvider([user, answer('openai')], [])).toBeNull()
  })
})

/**
 * The whole path, with the database and the provider call replaced. The
 * organization holds keys for two providers, and the list comes back in
 * alphabetical order the way org_api_key_providers returns it.
 */
describe('draftEscalation with two providers configured', () => {
  type Row = { role: string; content: string; provider: string | null }

  /** A stand in for the org scoped client: each table answers its one read. */
  const clientWith = (messages: Row[]) => {
    const chain = (result: unknown) => {
      const q: Record<string, unknown> = {}
      for (const name of ['select', 'eq', 'order']) q[name] = () => q
      q.maybeSingle = async () => result
      q.then = (resolve: (v: unknown) => unknown) => resolve(result)
      return q
    }
    return {
      from: (table: string) => {
        if (table === 'chat_conversations') {
          return chain({ data: { id: 'c1', created_by: 'user_1', title: 'Printer' }, error: null })
        }
        if (table === 'chat_messages') return chain({ data: messages, error: null })
        if (table === 'organizations') return chain({ data: { id: 'org-uuid' }, error: null })
        throw new Error(`unexpected table ${table}`)
      },
      rpc: async (name: string) => {
        expect(name).toBe('org_api_key_providers')
        return { data: ['anthropic', 'openai'], error: null }
      },
    }
  }

  const conversation = (provider: string | null): Row[] => [
    { role: 'user', content: 'The printer on floor two will not print.', provider: null },
    { role: 'assistant', content: 'Try turning it off and on.', provider },
  ]

  beforeEach(() => {
    vi.clearAllMocks()
    mocks.auth.mockResolvedValue({ userId: 'user_1' })
    mocks.checkChatRateLimit.mockReturnValue({ allowed: true })
    mocks.readProviderKey.mockImplementation(async (_org: string, p: string) => `key-for-${p}`)
    mocks.generateReply.mockResolvedValue({ text: 'Printer will not print\n\nIt was restarted.' })
  })

  it('sends the draft to the provider that answered, though another comes first on the list', async () => {
    mocks.createOrgScopedClient.mockResolvedValue({
      client: clientWith(conversation('openai')),
      orgId: 'org_1',
    })

    const draft = await draftEscalation('c1')

    expect(draft.title).toBe('Printer will not print')
    expect(mocks.generateReply).toHaveBeenCalledTimes(1)
    expect(mocks.generateReply.mock.calls[0][0]).toMatchObject({
      provider: 'openai',
      apiKey: 'key-for-openai',
    })
    // The key of the provider that never saw the conversation is not even read.
    expect(mocks.readProviderKey).toHaveBeenCalledTimes(1)
    expect(mocks.readProviderKey).toHaveBeenCalledWith('org-uuid', 'openai')
  })

  it('calls no provider when the one that answered is not one the organization holds a key for', async () => {
    // Answered under the Talvext account by a provider the organization has
    // no key for. Two other keys are held, and neither is used.
    mocks.createOrgScopedClient.mockResolvedValue({
      client: clientWith(conversation('google')),
      orgId: 'org_1',
    })

    const draft = await draftEscalation('c1')

    expect(mocks.generateReply).not.toHaveBeenCalled()
    expect(mocks.readProviderKey).not.toHaveBeenCalled()
    // The member still reaches a ticket form with something in it.
    expect(draft.title.length).toBeGreaterThan(0)
    expect(draft.description).toContain('The printer on floor two will not print.')
  })

  it('sends at most the first 12,000 characters', async () => {
    const long = [
      { role: 'user', content: 'a'.repeat(20000), provider: null },
      { role: 'assistant', content: 'b', provider: 'anthropic' },
    ]
    mocks.createOrgScopedClient.mockResolvedValue({ client: clientWith(long), orgId: 'org_1' })

    await draftEscalation('c1')

    const sent = mocks.generateReply.mock.calls[0][0].messages[0].content as string
    expect(sent.length).toBe('Transcript:\n\n'.length + 12000)
  })
})

describe('the privacy policy describes the same choice', () => {
  it('says the draft goes to the provider that gave the latest answer, or to none', () => {
    const source = PRIVACY.source.replace(/\s+/g, ' ')
    expect(source).toContain(
      'and your organization has its own key for the provider that gave the latest answer, the conversation is sent to that provider once more',
    )
    expect(source).toContain('At most the first 12,000 characters are sent.')
    expect(source).toContain('Otherwise the draft is put together without an AI provider.')
    // The sentence this replaced named a second provider as a fallback.
    expect(source).not.toContain("another of your organization's own providers")
  })
})

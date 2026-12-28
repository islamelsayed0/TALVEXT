import { beforeEach, describe, expect, it, vi } from 'vitest'

import { PRIVACY } from '@/app/(legal)/_content/privacy'
import {
  TRANSCRIPT_MAX_MESSAGES,
  draftEscalation,
  draftProvider,
  latestAnswerProvider,
  transcriptHead,
} from '@/lib/chat/escalation'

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

  /** max_rows in supabase/config.toml: what a read with no limit is cut to. */
  const API_MAX_ROWS = 1000

  /** Every read of chat_messages the code under test made, as it was asked. */
  type MessageRead = {
    filters: string[]
    order: { column: string; ascending: boolean } | null
    limit: number | null
  }
  let reads: MessageRead[] = []

  /**
   * A stand in for the org scoped client. chat_messages answers the way the
   * API does: the filters are applied, the rows come back in the order asked
   * for, a limit is honored, and a read is never longer than the API's own
   * cap. The array is the conversation in the order it happened. A stand in
   * that hands back every row whatever was asked cannot tell a correct read
   * from one that is quietly cut short, which is the fault this file is for.
   */
  const clientWith = (messages: Row[]) => {
    const single = (result: unknown) => {
      const q: Record<string, unknown> = {}
      for (const name of ['select', 'eq']) q[name] = () => q
      q.maybeSingle = async () => result
      return q
    }
    const messageRead = () => {
      const read: MessageRead = { filters: [], order: null, limit: null }
      reads.push(read)
      // created_at is the position in the conversation.
      let rows = messages.map((m, at) => ({ ...m, created_at: at }))
      let columns: string[] | null = null
      const q = {
        select: (list?: string) => {
          columns = list ? list.split(',').map((c) => c.trim()) : null
          return q
        },
        eq: (column: keyof Row | 'conversation_id', value: unknown) => {
          read.filters.push(`${column}=${String(value)}`)
          if (column !== 'conversation_id') rows = rows.filter((r) => r[column] === value)
          return q
        },
        not: (column: keyof Row, operator: string, value: unknown) => {
          expect([operator, value]).toEqual(['is', null])
          read.filters.push(`${column} is not null`)
          rows = rows.filter((r) => r[column] !== null)
          return q
        },
        order: (column: string, options: { ascending: boolean }) => {
          expect(column).toBe('created_at')
          read.order = { column, ascending: options.ascending }
          return q
        },
        limit: (n: number) => {
          read.limit = n
          return q
        },
        then: (resolve: (v: unknown) => unknown) => {
          const sorted = [...rows].sort((a, b) =>
            read.order?.ascending === false
              ? b.created_at - a.created_at
              : a.created_at - b.created_at,
          )
          const kept = sorted.slice(0, Math.min(read.limit ?? API_MAX_ROWS, API_MAX_ROWS))
          const data = kept.map((row) => {
            if (!columns) return row
            return Object.fromEntries(
              columns.map((c) => [c, (row as Record<string, unknown>)[c]]),
            )
          })
          return resolve({ data, error: null })
        },
      }
      return q
    }
    return {
      from: (table: string) => {
        if (table === 'chat_conversations') {
          return single({ data: { id: 'c1', created_by: 'user_1', title: 'Printer' }, error: null })
        }
        if (table === 'chat_messages') return messageRead()
        if (table === 'organizations') return single({ data: { id: 'org-uuid' }, error: null })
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
    reads = []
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

  /**
   * A conversation longer than one read of the API. The escalation used to
   * read it oldest first with no limit and take the last answer it was
   * given, which on a conversation this long is an answer from the middle.
   */
  const longConversation = (answers: (at: number) => string | null): Row[] =>
    Array.from({ length: 1002 }, (_, i) => {
      const at = i + 1
      return at % 2 === 1
        ? { role: 'user', content: `Question ${at}`, provider: null }
        : { role: 'assistant', content: `Answer ${at}`, provider: answers(at) }
    })

  it('calls no provider when the latest answer of a long conversation came from one with no key', async () => {
    // Message 1,000 was answered by OpenAI and message 1,002 by Google. The
    // organization holds keys for Anthropic and OpenAI only. The conversation
    // has since been to Google, so the rule says no provider drafts.
    mocks.createOrgScopedClient.mockResolvedValue({
      client: clientWith(longConversation((at) => (at === 1002 ? 'google' : 'openai'))),
      orgId: 'org_1',
    })

    const draft = await draftEscalation('c1')

    expect(mocks.generateReply).not.toHaveBeenCalled()
    expect(mocks.readProviderKey).not.toHaveBeenCalled()
    expect(draft.description).toContain('Question 1')
  })

  it('follows a change of provider that happened past the first thousand messages', async () => {
    mocks.createOrgScopedClient.mockResolvedValue({
      client: clientWith(longConversation((at) => (at === 1002 ? 'openai' : 'anthropic'))),
      orgId: 'org_1',
    })

    await draftEscalation('c1')

    expect(mocks.generateReply).toHaveBeenCalledTimes(1)
    expect(mocks.generateReply.mock.calls[0][0]).toMatchObject({ provider: 'openai' })
    expect(mocks.readProviderKey).toHaveBeenCalledWith('org-uuid', 'openai')
  })

  it('asks for the latest answer on its own, newest first, one row', async () => {
    const client = clientWith(longConversation((at) => (at === 1002 ? 'google' : 'openai')))

    expect(await latestAnswerProvider(client as never, 'c1')).toBe('google')

    expect(reads).toEqual([
      {
        filters: ['conversation_id=c1', 'role=assistant', 'provider is not null'],
        order: { column: 'created_at', ascending: false },
        limit: 1,
      },
    ])
  })

  it('skips an answer that names no provider when it looks for the latest one', async () => {
    const client = clientWith([
      { role: 'user', content: 'Hello', provider: null },
      { role: 'assistant', content: 'Hi', provider: 'anthropic' },
      { role: 'user', content: 'More', provider: null },
      { role: 'assistant', content: 'Sure', provider: null },
    ])
    expect(await latestAnswerProvider(client as never, 'c1')).toBe('anthropic')
    expect(await latestAnswerProvider(clientWith([]) as never, 'c1')).toBeNull()
  })

  it('reads the transcript oldest first under a limit of its own, below the API cap', async () => {
    const client = clientWith(longConversation(() => 'openai'))

    const head = await transcriptHead(client as never, 'c1')

    expect(TRANSCRIPT_MAX_MESSAGES).toBeLessThan(API_MAX_ROWS)
    expect(reads).toEqual([
      {
        filters: ['conversation_id=c1'],
        order: { column: 'created_at', ascending: true },
        limit: TRANSCRIPT_MAX_MESSAGES,
      },
    ])
    expect(head).toHaveLength(TRANSCRIPT_MAX_MESSAGES)
    expect(head[0]).toEqual({ role: 'user', content: 'Question 1' })
    expect(head.at(-1)).toEqual({
      role: 'assistant',
      content: `Answer ${TRANSCRIPT_MAX_MESSAGES}`,
    })
  })

  it('sends the start of a long conversation, in the order it happened', async () => {
    mocks.createOrgScopedClient.mockResolvedValue({
      client: clientWith(longConversation(() => 'openai')),
      orgId: 'org_1',
    })

    await draftEscalation('c1')

    const sent = mocks.generateReply.mock.calls[0][0].messages[0].content as string
    expect(sent.startsWith('Transcript:\n\nUser: Question 1\n\nAssistant: Answer 2\n\n')).toBe(true)
    expect(sent.length).toBeLessThanOrEqual('Transcript:\n\n'.length + 12000)
    // The bound on rows is under the cap on characters here, so the row
    // bound is what ends this transcript.
    expect(sent.endsWith(`Assistant: Answer ${TRANSCRIPT_MAX_MESSAGES}`)).toBe(true)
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

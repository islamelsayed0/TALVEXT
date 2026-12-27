import { describe, expect, it, vi } from 'vitest'

vi.mock('@clerk/nextjs/server', () => ({ auth: vi.fn() }))

import { PRIVACY } from '@/app/(legal)/_content/privacy'
import { HISTORY_LIMIT, recentHistory } from '@/lib/chat/engine'

/**
 * The earlier turns sent to the AI provider with a new message.
 *
 * The policy says "up to the last 40". The engine used to read every turn
 * oldest first and keep the tail. The API hands a plain read 1,000 rows at
 * most, so in a conversation longer than that the tail of what came back was
 * turns 961 to 1,000, not the last 40. The fake below keeps that row limit,
 * so the old way of asking fails this test.
 */

const API_ROW_LIMIT = 1000

type Turn = { role: 'user' | 'assistant'; content: string; created_at: number }

/** A stand in for the API: it sorts, limits, and never returns more than the row limit. */
function clientOver(rows: Turn[]) {
  const asked = { ascending: true as boolean, limit: null as number | null, conversation: '' }
  const query = {
    select: () => query,
    eq: (_column: string, value: string) => {
      asked.conversation = value
      return query
    },
    order: (_column: string, options: { ascending: boolean }) => {
      asked.ascending = options.ascending
      return query
    },
    limit: (n: number) => {
      asked.limit = n
      return query
    },
    then: (resolve: (v: { data: Turn[]; error: null }) => unknown) => {
      const sorted = [...rows].sort((a, b) =>
        asked.ascending ? a.created_at - b.created_at : b.created_at - a.created_at,
      )
      const cap = Math.min(asked.limit ?? API_ROW_LIMIT, API_ROW_LIMIT)
      return resolve({ data: sorted.slice(0, cap), error: null })
    },
  }
  const client = { from: () => query } as unknown as Parameters<typeof recentHistory>[0]
  return { client, asked }
}

const conversation = (length: number): Turn[] =>
  Array.from({ length }, (_, i) => ({
    role: i % 2 === 0 ? 'user' : 'assistant',
    content: `turn ${i + 1}`,
    created_at: i + 1,
  }))

describe('recentHistory', () => {
  it('returns the last 40 turns of a conversation longer than the API row limit, oldest first', async () => {
    const { client, asked } = clientOver(conversation(1200))

    const history = await recentHistory(client, 'c1')

    expect(history).toHaveLength(HISTORY_LIMIT)
    expect(history[0].content).toBe('turn 1161')
    expect(history.at(-1)!.content).toBe('turn 1200')
    // Asked for by the database, not trimmed afterward.
    expect(asked).toEqual({ ascending: false, limit: HISTORY_LIMIT, conversation: 'c1' })
  })

  it('returns a short conversation whole and in order', async () => {
    const { client } = clientOver(conversation(3))
    const history = await recentHistory(client, 'c1')
    expect(history).toEqual([
      { role: 'user', content: 'turn 1' },
      { role: 'assistant', content: 'turn 2' },
      { role: 'user', content: 'turn 3' },
    ])
  })

  it('is empty for a conversation with no turns', async () => {
    const { client } = clientOver([])
    expect(await recentHistory(client, 'c1')).toEqual([])
  })

  it('is the number the privacy policy prints', () => {
    expect(PRIVACY.source).toContain(
      `earlier messages from the same conversation, up to the last ${HISTORY_LIMIT}`,
    )
  })
})

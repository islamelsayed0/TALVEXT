import 'server-only'

import { auth } from '@clerk/nextjs/server'

import { createOrgScopedClient } from '@/lib/db/client'
import { OrgNotSyncedError } from '@/lib/db/monitors'
import type { AiProvider, ChatMessage } from '@/lib/db/types'
import { readProviderKey } from './key-vault'
import { generateReply } from './providers'
import { isAiProvider } from './providers-meta'
import { checkChatRateLimit } from './rate-limit'

/**
 * Draft a ticket from a chat conversation for escalation (Task 5 addendum). The
 * title and summary are AI drafted from the transcript, then fully editable by
 * the member before submit. The draft is written by the provider that answered
 * the conversation (draftProvider below), never by another one. If drafting
 * fails or cannot happen (no key for that provider, provider down), a solid
 * deterministic draft is used instead, so the escalation path
 * NEVER dead ends: the recommended path always reaches a prefilled ticket form.
 *
 * The caller must be the conversation's creator; RLS enforces visibility and
 * this checks ownership. The assistant never creates the ticket itself; this
 * only produces the prefill, and the member confirms and submits.
 */

const DRAFT_SYSTEM = `You are drafting a help desk ticket from a chat transcript between a person and an assistant. Write a short, specific title on the first line, no label, under twelve words. Then a blank line. Then a plain language summary of the problem and what was already tried, two to four short sentences, written for the IT team. Add no preamble and no closing. Do not invent details that are not in the transcript.`

const TITLE_MAX = 200
const TRANSCRIPT_MAX_CHARS = 12000

/**
 * How many messages the transcript read asks for, oldest first.
 *
 * The bound is ours on purpose. A plain read is cut at 1,000 rows by the API
 * (max_rows in supabase/config.toml) without saying so, and a limit nobody
 * chose is how the provider choice went wrong on a long conversation. 500 is
 * under that cap, so the cut is always this one. It does not shorten what a
 * provider is sent in practice: the draft takes the first 12,000 characters,
 * and 500 messages with their speaker labels pass 12,000 characters unless
 * they average under about 13 characters each.
 *
 * Oldest first is the order the draft needs. The privacy policy promises "at
 * most the first 12,000 characters", and the draft that uses no provider
 * quotes the first thing the person asked.
 */
export const TRANSCRIPT_MAX_MESSAGES = 500

type ScopedClient = Pick<
  Awaited<ReturnType<typeof createOrgScopedClient>>['client'],
  'from'
>

export type EscalationDraft = { title: string; description: string }

function fallbackDraft(
  conversationTitle: string,
  messages: ReadonlyArray<Pick<ChatMessage, 'role' | 'content'>>,
): EscalationDraft {
  const firstUser = messages.find((m) => m.role === 'user')?.content ?? ''
  const lines = [
    'This request was started with the assistant and sent to the team.',
  ]
  if (firstUser) {
    lines.push('', 'What was asked:', firstUser)
  }
  lines.push('', 'You can edit anything above before sending.')
  return {
    title: `Help needed: ${conversationTitle}`.slice(0, TITLE_MAX),
    description: lines.join('\n'),
  }
}

function parseDraft(text: string, fallback: EscalationDraft): EscalationDraft {
  const trimmed = text.trim()
  if (trimmed === '') return fallback
  const nl = trimmed.indexOf('\n')
  const rawTitle = (nl === -1 ? trimmed : trimmed.slice(0, nl)).trim()
  const rawBody = (nl === -1 ? '' : trimmed.slice(nl + 1)).trim()
  // Strip a stray wrapping quote or markdown heading marker from the title.
  const title = rawTitle.replace(/^["'#\s]+|["']+$/g, '').slice(0, TITLE_MAX)
  return {
    title: title || fallback.title,
    description: rawBody || trimmed,
  }
}

/**
 * Which provider drafts the ticket: the one that gave the latest answer in
 * this conversation, and only when the organization holds its own key for
 * it. Otherwise none, and the caller uses the draft that needs no provider.
 *
 * The rule is about where a conversation travels. It has already been to the
 * provider that answered, so sending it there once more shows it to no new
 * company. The first provider on the organization's list, which is what this
 * used to pick, can be one that has never seen it. The privacy policy says
 * "the provider" in section 3, and tests/chat-escalation.test.ts holds both.
 * Exported for tests.
 */
export function draftProvider(
  messages: ReadonlyArray<Pick<ChatMessage, 'role' | 'provider'>>,
  configured: readonly AiProvider[],
): AiProvider | null {
  const latest = messages.findLast((m) => m.role === 'assistant' && m.provider)
  return configured.find((p) => p === latest?.provider) ?? null
}

/**
 * The provider of the newest answer in a conversation, asked for on its own:
 * assistant messages that name a provider, newest first, one row.
 *
 * It is a separate read because the transcript read is bounded and oldest
 * first. Deciding from that list means deciding from whatever the bound
 * kept, and on a long conversation that is an old answer. A conversation
 * that changed provider late would then be sent to the earlier provider,
 * which is the one thing draftProvider exists to prevent. Exported for tests.
 */
export async function latestAnswerProvider(
  client: ScopedClient,
  conversationId: string,
): Promise<string | null> {
  const { data, error } = await client
    .from('chat_messages')
    .select('provider')
    .eq('conversation_id', conversationId)
    .eq('role', 'assistant')
    .not('provider', 'is', null)
    .order('created_at', { ascending: false })
    .limit(1)
  if (error) throw error
  return data?.[0]?.provider ?? null
}

/**
 * The start of a conversation, oldest first, at most TRANSCRIPT_MAX_MESSAGES
 * messages. See that constant for why the bound and why this order.
 * Exported for tests.
 */
export async function transcriptHead(
  client: ScopedClient,
  conversationId: string,
): Promise<Pick<ChatMessage, 'role' | 'content'>[]> {
  const { data, error } = await client
    .from('chat_messages')
    .select('role, content')
    .eq('conversation_id', conversationId)
    .order('created_at', { ascending: true })
    .limit(TRANSCRIPT_MAX_MESSAGES)
  if (error) throw error
  return data ?? []
}

export async function draftEscalation(
  conversationId: string,
): Promise<EscalationDraft> {
  const { userId } = await auth()
  if (!userId) throw new Error('No signed in user on this session.')

  const { client, orgId } = await createOrgScopedClient()

  const { data: convo, error: cErr } = await client
    .from('chat_conversations')
    .select('id, created_by, title')
    .eq('id', conversationId)
    .maybeSingle()
  if (cErr) throw cErr
  if (!convo || convo.created_by !== userId) {
    throw new Error('That conversation is not available.')
  }

  const messages = await transcriptHead(client, conversationId)

  const fallback = fallbackDraft(convo.title, messages)

  // The provider call rides the same limiter as chat sends (audit M2): this
  // was the one unthrottled path to the org's key. Throttled means the
  // DETERMINISTIC draft, not a dead end, so the escalation flow itself is
  // never rate limited, only the spend is.
  if (!checkChatRateLimit(orgId, userId).allowed) {
    return fallback
  }

  // Try an AI draft; any failure falls back so escalation never dead ends.
  try {
    const { data: org } = await client
      .from('organizations')
      .select('id')
      .eq('clerk_org_id', orgId)
      .maybeSingle()
    if (!org) throw new OrgNotSyncedError()

    const { data: providerRows } = await client.rpc('org_api_key_providers')
    const providers = (providerRows ?? []).filter(isAiProvider)
    // Decided from the newest answer itself, never from the transcript
    // above, which is only the start of a long conversation.
    const latest = await latestAnswerProvider(client, conversationId)
    const provider = draftProvider(
      latest ? [{ role: 'assistant', provider: latest }] : [],
      providers,
    )
    if (!provider) return fallback

    const apiKey = await readProviderKey(org.id, provider)
    if (!apiKey) return fallback

    const transcript = messages
      .map((m) => `${m.role === 'user' ? 'User' : 'Assistant'}: ${m.content}`)
      .join('\n\n')
      .slice(0, TRANSCRIPT_MAX_CHARS)

    const reply = await generateReply({
      provider,
      apiKey,
      system: DRAFT_SYSTEM,
      messages: [{ role: 'user', content: `Transcript:\n\n${transcript}` }],
    })
    return parseDraft(reply.text, fallback)
  } catch {
    return fallback
  }
}

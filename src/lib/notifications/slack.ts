import 'server-only'

import type { DiscordEmbed } from './discord'

/**
 * Slack incoming webhook notifications, the third and last alert channel
 * (docs/DECISIONS.md 2026-12-27). Built beside discord.ts and to the same
 * rules: nothing here touches the database, nothing here throws, and a
 * failure is described by a status line alone.
 *
 * A webhook address is capability bearing (anyone holding it can post into
 * the channel), so it is never logged and never put in an error.
 *
 * The words are not written a second time. Every alert already has a Discord
 * card whose title, description and fields are the agreed copy, so the Slack
 * message is made from that card. The card's color is dropped on the way:
 * Slack gets the state in words ("is down", "recovered", "has expired"), which
 * is what every title already says.
 *
 * The payload shape (a top level `text` plus `blocks` of section blocks with
 * mrkdwn text and fields) is the one in Slack's own incoming webhooks guide,
 * "Sending messages using incoming webhooks" on docs.slack.dev.
 */

/** How long one post may take, so a slow Slack is given up on rather than
 * waited for. This bounds one post and nothing more. What keeps a run of slow
 * posts from using up the monitoring sweep is the queue and the budget in the
 * sweep route, not this number. */
const SLACK_TIMEOUT_MS = 5_000

/** Slack's limits for a section block: its text, each field, and how many. */
const SECTION_TEXT_MAX = 3000
const FIELD_TEXT_MAX = 2000
const FIELDS_MAX = 10

/** The one host a Slack address may be on. The privacy page names it as the
 * place alert text goes, and tests/legal-pages.test.ts holds the two together. */
export const SLACK_HOST = 'hooks.slack.com'
/** The part after the host: /services/ and then one or more parts separated
 * by single slashes. A part is letters, digits, underscores and dashes, which
 * covers the identifiers Slack issues. Nothing else: no dot, no percent sign,
 * no empty part, no trailing slash. The column's check constraint in
 * migration 034 is the same expression. */
const SLACK_PATH = /^\/services\/[A-Za-z0-9_-]+(\/[A-Za-z0-9_-]+)*$/

/**
 * Accepts a Slack incoming webhook address and returns its normalized form,
 * or null for anything that is not one. The settings form refuses to save a
 * null, and the sender refuses to post to one.
 *
 * The rule is deliberately narrow: https only, the host exactly
 * hooks.slack.com, no user name or password, no port other than the default,
 * and a path under /services/. An address that spells out :443 is the same
 * address: the URL parser reads the default port as no port, and the result
 * below is written without one. Every other port is refused.
 * This server makes the request, so the same rule is what stops
 * the field being used to point the server at an internal address or at a
 * host that only looks like Slack. The result is rebuilt from the parts that
 * were checked, so a query string or fragment never survives.
 */
export function normalizeSlackWebhookUrl(raw: string): string | null {
  const trimmed = raw.trim()
  if (!trimmed) return null
  try {
    const url = new URL(trimmed)
    if (url.protocol !== 'https:') return null
    if (url.username !== '' || url.password !== '') return null
    if (url.port !== '') return null
    if (url.hostname.toLowerCase() !== SLACK_HOST) return null
    if (!SLACK_PATH.test(url.pathname)) return null
    return `https://${SLACK_HOST}${url.pathname}`
  } catch {
    return null
  }
}

export type SlackTextObject = { type: 'mrkdwn'; text: string }

export type SlackSectionBlock =
  | { type: 'section'; text: SlackTextObject }
  | { type: 'section'; fields: SlackTextObject[] }

/** The body posted to the webhook. `text` is complete on its own: it is what
 * a notification shows, and what a client that draws no blocks shows. */
export type SlackMessage = { text: string; blocks: SlackSectionBlock[] }

/**
 * Slack reads three characters as control characters in message text. They
 * are replaced as Slack's formatting guide says, so a monitor named with an
 * angle bracket shows as typed and cannot become a link or a channel mention.
 */
function escapeSlackText(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

function clip(value: string, max: number): string {
  return value.length <= max ? value : `${value.slice(0, max - 1)}…`
}

/**
 * The Slack message for an alert, made from that alert's Discord card so the
 * two channels always say the same thing. Title in bold, the description
 * under it, then the card's fields as label and value pairs.
 */
export function slackMessageFromEmbed(
  embed: Pick<DiscordEmbed, 'title' | 'description' | 'fields'>,
): SlackMessage {
  const title = escapeSlackText(embed.title)
  const description = embed.description ? escapeSlackText(embed.description) : null
  const fields = (embed.fields ?? []).slice(0, FIELDS_MAX).map((field) => ({
    name: escapeSlackText(field.name),
    value: escapeSlackText(field.value),
  }))

  const text = [
    title,
    ...(description ? [description] : []),
    ...fields.map((field) => `${field.name}: ${field.value}`),
  ].join('\n')

  const blocks: SlackSectionBlock[] = [
    {
      type: 'section',
      text: {
        type: 'mrkdwn',
        text: clip(description ? `*${title}*\n${description}` : `*${title}*`, SECTION_TEXT_MAX),
      },
    },
  ]
  if (fields.length > 0) {
    blocks.push({
      type: 'section',
      fields: fields.map((field) => ({
        type: 'mrkdwn',
        text: clip(`*${field.name}*\n${field.value}`, FIELD_TEXT_MAX),
      })),
    })
  }

  return { text, blocks }
}

/** The message for a test triggered from Settings. Clearly not a real incident. */
export function buildTestSlackMessage(): SlackMessage {
  return slackMessageFromEmbed({
    title: 'Talvext test notification',
    description:
      'Your Slack alerts are set up correctly. This is a test from Settings, not a real incident.',
  })
}

/**
 * Posts one message to a webhook. Never throws: any failure comes back as
 * ok false with a status only description, so the caller can log without
 * ever holding the webhook address or a response body.
 *
 * The address is checked again here, not only when it was saved. A row that
 * reached the database some other way still cannot make this server call
 * anything but Slack. Redirects are refused for the same reason.
 */
export async function postSlackWebhook(
  webhookUrl: string,
  message: SlackMessage,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const url = normalizeSlackWebhookUrl(webhookUrl)
  if (url === null) {
    return { ok: false, error: 'Slack webhook address is not valid' }
  }
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(message),
      redirect: 'error',
      signal: AbortSignal.timeout(SLACK_TIMEOUT_MS),
    })
    if (!res.ok) {
      return { ok: false, error: `Slack returned HTTP ${res.status}` }
    }
    return { ok: true }
  } catch {
    return { ok: false, error: 'Slack webhook request failed' }
  }
}

import 'server-only'

import { logError, type LogEvent } from '@/lib/log'

import {
  buildCertExpiryEmbed,
  buildDownEmbed,
  buildRecoveredEmbed,
  postDiscordWebhook,
  type DiscordEmbed,
} from './discord'
import {
  buildCertExpiryEmail,
  buildDownEmail,
  buildRecoveredEmail,
  sendAlertEmail,
} from './email'
import { postSlackWebhook, slackMessageFromEmbed, type SlackMessage } from './slack'

/**
 * The single fan out point for incident notifications (BRD F10). The cron
 * sweep calls notifyIncidentEvent after an incident write succeeds, and this
 * module decides which channels fire based on the org's settings row. It is
 * rewritten from NetPulse lib/notifications/monitor-notify.ts against this
 * project's shapes; the never throw discipline is the part that ported.
 *
 * Guarantees the sweep relies on:
 *   - Never throws. A provider failure is logged (status only, no tenant
 *     data, no URLs, no addresses) and swallowed; the incident row already
 *     stands and the sweep moves on.
 *   - The reopen cooldown lives here: a reopen inside alertCooldownMinutes
 *     of the incident's last notification sends nothing on any channel.
 *     Opens and resolves always send.
 *   - The email toggles gate email only. Discord and Slack each fire for
 *     every event whenever their webhook is configured; configuring it is
 *     the opt in.
 *   - The three channels are independent. Each one is tried on its own, so
 *     a channel that fails never stops another.
 *   - The three channels go out at the same time, and each is given at most
 *     CHANNEL_TIMEOUT_MS. One message therefore costs its caller the slowest
 *     channel, never the sum of them, and never more than that ceiling
 *     whatever a provider does. A channel that passes it is logged and left.
 */

/**
 * The longest this module waits on one channel for one message.
 *
 * Slack carries its own five second timeout (slack.ts). Discord and the email
 * client carry none, so before this a request that never answered held its
 * caller for as long as the platform let the function live. Six seconds is
 * one above Slack's, so that Slack's own timeout, whose log line says more,
 * is the one that normally fires.
 */
export const CHANNEL_TIMEOUT_MS = 6_000

type ChannelName = 'email' | 'discord' | 'slack'

type WebhookResult = { ok: true } | { ok: false; error: string }

/** The log lines one kind of message writes, one set per fan out below. */
type ChannelEvents = {
  emailFailed: LogEvent
  discordFailed: LogEvent
  discordRejected: LogEvent
  slackFailed: LogEvent
  slackRejected: LogEvent
}

/**
 * Waits for one send, up to the ceiling. Resolves either way: a send that
 * passes the ceiling is reported as timed out and no longer waited for. It
 * cannot be called back, so the request may still land afterwards.
 */
async function withinChannelTimeout<T>(
  send: Promise<T>,
): Promise<{ timedOut: false; value: T } | { timedOut: true }> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const ceiling = new Promise<{ timedOut: true }>((resolve) => {
    timer = setTimeout(() => resolve({ timedOut: true }), CHANNEL_TIMEOUT_MS)
  })
  try {
    return await Promise.race([
      send.then((value) => ({ timedOut: false as const, value })),
      ceiling,
    ])
  } finally {
    clearTimeout(timer)
  }
}

function logTimedOut(channel: ChannelName): void {
  // The channel's name only: no address, no webhook, no message.
  logError('notifications.dispatch.channel_timed_out', 'failed', { channel })
}

/**
 * Sends one message on every channel it was given, all at once, each inside
 * its own try and its own ceiling. Never throws.
 */
async function deliver(
  senders: NotifySenders,
  events: ChannelEvents,
  message: {
    email?: { to: string; subject: string; text: string }
    discord?: { webhook: string; embed: DiscordEmbed }
    slack?: { webhook: string; embed: DiscordEmbed }
  },
): Promise<void> {
  const webhook = async (
    channel: 'discord' | 'slack',
    post: () => Promise<WebhookResult>,
    failed: LogEvent,
    rejected: LogEvent,
  ) => {
    try {
      const outcome = await withinChannelTimeout(post())
      if (outcome.timedOut) return logTimedOut(channel)
      if (!outcome.value.ok) {
        // The error is a status line built by discord.ts or slack.ts, never
        // the webhook address and never the message contents.
        logError(rejected, 'rejected', { reason: outcome.value.error })
      }
    } catch {
      logError(failed, 'failed')
    }
  }

  const tries: Promise<void>[] = []
  const { email, discord, slack } = message
  if (email) {
    tries.push(
      (async () => {
        try {
          const outcome = await withinChannelTimeout(senders.sendEmail(email))
          if (outcome.timedOut) logTimedOut('email')
        } catch {
          logError(events.emailFailed, 'failed')
        }
      })(),
    )
  }
  if (discord) {
    tries.push(
      webhook(
        'discord',
        () => senders.postDiscord(discord.webhook, discord.embed),
        events.discordFailed,
        events.discordRejected,
      ),
    )
  }
  if (slack) {
    tries.push(
      webhook(
        'slack',
        // One card, written once. Discord gets it as it is; Slack gets the
        // same words made into a Slack message.
        () => senders.postSlack(slack.webhook, slackMessageFromEmbed(slack.embed)),
        events.slackFailed,
        events.slackRejected,
      ),
    )
  }
  await Promise.all(tries)
}

const INCIDENT_EVENTS: ChannelEvents = {
  emailFailed: 'notifications.dispatch.email_failed',
  discordFailed: 'notifications.dispatch.discord_failed',
  discordRejected: 'notifications.dispatch.discord_rejected',
  slackFailed: 'notifications.dispatch.slack_failed',
  slackRejected: 'notifications.dispatch.slack_rejected',
}

const CERT_EVENTS: ChannelEvents = {
  emailFailed: 'notifications.dispatch.cert_email_failed',
  discordFailed: 'notifications.dispatch.cert_discord_failed',
  discordRejected: 'notifications.dispatch.cert_discord_rejected',
  slackFailed: 'notifications.dispatch.cert_slack_failed',
  slackRejected: 'notifications.dispatch.cert_slack_rejected',
}

const COST_EVENTS: ChannelEvents = {
  emailFailed: 'notifications.dispatch.cost_email_failed',
  discordFailed: 'notifications.dispatch.cost_discord_failed',
  discordRejected: 'notifications.dispatch.cost_discord_rejected',
  slackFailed: 'notifications.dispatch.cost_slack_failed',
  slackRejected: 'notifications.dispatch.cost_slack_rejected',
}

export type IncidentNotifyEvent = 'open' | 'reopen' | 'resolve'

/** The org's settings row, as the data layer or the cron sweep reads it. */
export type NotifyChannelSettings = {
  notificationEmail: string | null
  discordWebhook: string | null
  slackWebhook: string | null
  emailOnOpen: boolean
  emailOnResolve: boolean
  alertCooldownMinutes: number
}

export type NotifyMonitor = { name: string; url: string }

export type NotifyContext = {
  /** When the event happened (openedAt, reopenedAt, or resolvedAt). */
  occurredAtIso: string
  /** incidents.last_notified_at before this event, for the reopen cooldown. */
  lastNotifiedAtIso: string | null
}

/**
 * The channel transports, injectable so the unit suite can drive every
 * branch without a network. Production callers omit this and get the real
 * Resend, Discord and Slack senders.
 */
export type NotifySenders = {
  sendEmail: (input: { to: string; subject: string; text: string }) => Promise<void>
  postDiscord: (
    webhookUrl: string,
    embed: DiscordEmbed,
  ) => Promise<{ ok: true } | { ok: false; error: string }>
  postSlack: (
    webhookUrl: string,
    message: SlackMessage,
  ) => Promise<{ ok: true } | { ok: false; error: string }>
}

const REAL_SENDERS: NotifySenders = {
  sendEmail: sendAlertEmail,
  postDiscord: postDiscordWebhook,
  postSlack: postSlackWebhook,
}

/**
 * True when a maintenance window is holding this monitor's notifications at
 * the given instant. Suppression silences NOTIFICATIONS ONLY (migration 021):
 * checks still run, incidents still open and resolve, the timeline stays
 * true; a suppressed send is skipped, not queued. The catch up in the cron
 * sweep is what keeps a real outage that outlives the window from being
 * swallowed.
 */
export function suppressedAt(
  suppressUntilIso: string | null,
  atMs: number,
): boolean {
  if (suppressUntilIso === null) return false
  const until = Date.parse(suppressUntilIso)
  return !Number.isNaN(until) && atMs < until
}

/**
 * True when an open incident must be alerted now that its monitor's window
 * has expired (spec ruling 5): the window is over, and the incident was
 * never notified after the window was set, whether because it opened inside
 * the window or because its only notification predates it. Without this, a
 * real outage that outlived the window would stay silent forever.
 */
export function needsCatchUp(input: {
  suppressUntilIso: string | null
  suppressSetAtIso: string | null
  lastNotifiedAtIso: string | null
  nowMs: number
}): boolean {
  if (input.suppressUntilIso === null) return false
  const until = Date.parse(input.suppressUntilIso)
  if (Number.isNaN(until) || input.nowMs < until) return false
  if (input.lastNotifiedAtIso === null) return true
  const setAt =
    input.suppressSetAtIso === null ? NaN : Date.parse(input.suppressSetAtIso)
  return !Number.isNaN(setAt) && Date.parse(input.lastNotifiedAtIso) < setAt
}

/**
 * True when a reopen at occurredAtIso falls inside the cooldown window
 * measured from the incident's last notification. Only reopens are ever
 * suppressed; open and resolve ignore the window entirely.
 */
export function reopenInsideCooldown(
  event: IncidentNotifyEvent,
  context: NotifyContext,
  cooldownMinutes: number,
): boolean {
  if (event !== 'reopen') return false
  if (context.lastNotifiedAtIso === null) return false
  const elapsedMs =
    Date.parse(context.occurredAtIso) - Date.parse(context.lastNotifiedAtIso)
  return elapsedMs < cooldownMinutes * 60 * 1000
}

/**
 * Fans one incident event out to the configured channels. Returns whether
 * any channel was actually invoked, so the caller can stamp
 * incidents.last_notified_at only when a notification really went out.
 */
export async function notifyIncidentEvent(
  settings: NotifyChannelSettings,
  monitor: NotifyMonitor,
  event: IncidentNotifyEvent,
  context: NotifyContext,
  senders: NotifySenders = REAL_SENDERS,
): Promise<{ attempted: boolean }> {
  if (reopenInsideCooldown(event, context, settings.alertCooldownMinutes)) {
    return { attempted: false }
  }

  const down = event !== 'resolve'
  const monitorInput = {
    monitorName: monitor.name,
    monitorUrl: monitor.url,
    occurredAtIso: context.occurredAtIso,
  }

  const email = settings.notificationEmail?.trim()
  const emailEnabled = down ? settings.emailOnOpen : settings.emailOnResolve
  const discord = settings.discordWebhook?.trim()
  const slack = settings.slackWebhook?.trim()
  const sendEmail = Boolean(email && emailEnabled)
  if (!sendEmail && !discord && !slack) return { attempted: false }

  const reopened = event === 'reopen'
  const body = down
    ? buildDownEmail({ ...monitorInput, reopened })
    : buildRecoveredEmail(monitorInput)
  const embed = down
    ? buildDownEmbed({ ...monitorInput, reopened })
    : buildRecoveredEmbed(monitorInput)

  await deliver(senders, INCIDENT_EVENTS, {
    email: email && sendEmail ? { to: email, subject: body.subject, text: body.text } : undefined,
    discord: discord ? { webhook: discord, embed } : undefined,
    slack: slack ? { webhook: slack, embed } : undefined,
  })

  return { attempted: true }
}

/**
 * Fans one certificate expiry warning out to the configured channels. A
 * warning, not an incident: nothing here touches the incidents tables, and
 * dedup lives in monitors.cert_alerted_threshold, written by the caller, so
 * this function carries no cooldown logic.
 *
 * Gating: the email rides emailOnOpen, the problem opening toggle, so an org
 * that silenced problem emails is not surprised by a new kind of them.
 * Discord and Slack fire whenever their webhook is configured, the standing
 * channel contract. Same never throw discipline as notifyIncidentEvent.
 */
export async function notifyCertExpiry(
  settings: NotifyChannelSettings,
  monitor: NotifyMonitor,
  info: { daysLeft: number; expiresAtIso: string; expired: boolean },
  senders: NotifySenders = REAL_SENDERS,
): Promise<{ attempted: boolean }> {
  const email = settings.notificationEmail?.trim()
  const discord = settings.discordWebhook?.trim()
  const slack = settings.slackWebhook?.trim()
  const sendEmail = Boolean(email && settings.emailOnOpen)
  if (!sendEmail && !discord && !slack) return { attempted: false }

  const input = {
    monitorName: monitor.name,
    monitorUrl: monitor.url,
    daysLeft: info.daysLeft,
    expiresAtIso: info.expiresAtIso,
    expired: info.expired,
  }
  const body = buildCertExpiryEmail(input)
  const embed = buildCertExpiryEmbed(input)

  await deliver(senders, CERT_EVENTS, {
    email: email && sendEmail ? { to: email, subject: body.subject, text: body.text } : undefined,
    discord: discord ? { webhook: discord, embed } : undefined,
    slack: slack ? { webhook: slack, embed } : undefined,
  })

  return { attempted: true }
}

/**
 * Fans one cloud cost alert (budget, password expiry, unusual day) out to
 * the configured channels. Dedup lives in the azure_connections ledgers,
 * written by the caller, so there is no cooldown logic here.
 *
 * Gating, by what the admin asked for. A budget alert is `always`: setting a
 * budget is the opt in, so it goes to the notification email whenever there
 * is one. The other two are warnings nobody asked for by name, so they ride
 * emailOnOpen like a certificate warning does: an org that silenced problem
 * emails is not surprised by a new kind of them. Discord and Slack fire
 * whenever their webhook is configured, the standing channel contract. Slack
 * gets the words of the Discord card. Never throws.
 */
export async function notifyCostAlert(
  settings: NotifyChannelSettings,
  message: { email: { subject: string; text: string }; embed: DiscordEmbed },
  gate: 'always' | 'emailOnOpen',
  senders: NotifySenders = REAL_SENDERS,
): Promise<{ attempted: boolean }> {
  const email = settings.notificationEmail?.trim()
  const discord = settings.discordWebhook?.trim()
  const slack = settings.slackWebhook?.trim()
  const sendEmail = Boolean(email && (gate === 'always' || settings.emailOnOpen))
  if (!sendEmail && !discord && !slack) return { attempted: false }

  await deliver(senders, COST_EVENTS, {
    email:
      email && sendEmail
        ? { to: email, subject: message.email.subject, text: message.email.text }
        : undefined,
    discord: discord ? { webhook: discord, embed: message.embed } : undefined,
    slack: slack ? { webhook: slack, embed: message.embed } : undefined,
  })

  return { attempted: true }
}

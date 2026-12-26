import type { CostAnomaly, CredentialThreshold } from '@/lib/azure/alerts'
import {
  dayLabel,
  describeAnomaly,
  formatMoney,
  subscriptionLabel,
} from '@/lib/azure/format'
import { CLOUD_NAME, SOURCE_NOUN, sourceLabel, type Cloud } from '@/lib/cloud/words'

import {
  DISCORD_CERT_WARNING_COLOR,
  DISCORD_DOWN_COLOR,
  TALVEXT_FOOTER,
  type DiscordEmbed,
} from './discord'
import type { AlertEmail } from './email'

/**
 * The words of the three cloud cost alerts, for email and for Discord. Pure
 * builders, like the certificate copy beside them: the cost collection run decides whether
 * to send, this decides what it says.
 *
 * Two rules the copy keeps. A subscription is named by its last four
 * characters, the way the screen names it everywhere but the connection
 * pane: an email is forwarded more easily than a page is. And the screens
 * call the service principal's secret "the password", so the email does too.
 *
 * The budget and unusual day alerts serve both clouds. `cloud` names which
 * one the words are about and is Azure when left out, so every Azure message
 * reads exactly as it did before AWS existed. The password alert is Azure's
 * alone: an AWS connection has no password to expire.
 */

export type CostAlertMessage = { email: AlertEmail; embed: DiscordEmbed }

/** "Dec 3, 2027" from an ISO instant, read as the calendar date entered. */
function dateLabel(iso: string): string {
  const day = iso.slice(0, 10)
  return `${dayLabel(day)}, ${day.slice(0, 4)}`
}

/** The month passed its budget. Sent once per month per subscription. */
export function buildBudgetAlert(input: {
  subscriptionId: string
  /** "December" */
  month: string
  monthToDate: number
  budget: number
  currency: string
  costsUrl: string
  /** Which cloud this is about. Azure when left out. */
  cloud?: Cloud
}): CostAlertMessage {
  const cloud = input.cloud ?? 'azure'
  const spent = formatMoney(input.monthToDate, input.currency)
  const budget = formatMoney(input.budget, input.currency)
  const name = sourceLabel(cloud, input.subscriptionId)
  const noun = SOURCE_NOUN[cloud]
  const title = `${CLOUD_NAME[cloud]} spend passed the ${input.month} budget`
  const lead = `${CLOUD_NAME[cloud]} has cost ${spent} so far in ${input.month}. The budget you set is ${budget}.`
  return {
    email: {
      subject: `[Talvext] ${title}`,
      text: [
        lead,
        '',
        `${noun}: ${name}`,
        `Spent so far: ${spent}`,
        `Budget: ${budget}`,
        '',
        `This is the only budget email for ${input.month}.`,
        `See the days and the services behind it: ${input.costsUrl}`,
      ].join('\n'),
    },
    embed: {
      title,
      description: lead,
      color: DISCORD_CERT_WARNING_COLOR,
      fields: [
        { name: noun, value: name, inline: false },
        { name: 'Spent so far', value: spent, inline: true },
        { name: 'Budget', value: budget, inline: true },
      ],
      footer: { text: TALVEXT_FOOTER },
    },
  }
}

/** The password is about to stop working, or has. One per band. */
export function buildCredentialExpiryAlert(input: {
  subscriptionId: string
  threshold: CredentialThreshold
  daysLeft: number
  expiresAtIso: string
  costsUrl: string
}): CostAlertMessage {
  const name = subscriptionLabel(input.subscriptionId)
  const on = dateLabel(input.expiresAtIso)
  const replace = `Replace it here: ${input.costsUrl}`

  if (input.threshold === 'expired') {
    const title = 'The Azure password has expired'
    const lead = `The password Talvext uses to read your Azure costs expired on ${on}. The cost numbers have stopped updating.`
    return {
      email: {
        subject: `[Talvext] ${title}`,
        text: [lead, '', `Subscription: ${name}`, `Expired: ${on}`, '', replace].join('\n'),
      },
      embed: {
        title,
        description: lead,
        color: DISCORD_DOWN_COLOR,
        fields: [
          { name: 'Subscription', value: name, inline: false },
          { name: 'Expired', value: on, inline: true },
        ],
        footer: { text: TALVEXT_FOOTER },
      },
    }
  }

  const when =
    input.daysLeft <= 1 ? 'in 1 day' : `in ${input.daysLeft} days`
  const title = `The Azure password expires ${when}`
  const lead = `The password Talvext uses to read your Azure costs expires on ${on}. After that the cost numbers stop updating until it is replaced.`
  return {
    email: {
      subject: `[Talvext] ${title}`,
      text: [lead, '', `Subscription: ${name}`, `Expires: ${on}`, '', replace].join('\n'),
    },
    embed: {
      title,
      description: lead,
      color: DISCORD_CERT_WARNING_COLOR,
      fields: [
        { name: 'Subscription', value: name, inline: false },
        { name: 'Expires', value: on, inline: true },
      ],
      footer: { text: TALVEXT_FOOTER },
    },
  }
}

/** One day cost far more than a typical one. One per day, at most. */
export function buildAnomalyAlert(input: {
  subscriptionId: string
  anomaly: CostAnomaly
  costsUrl: string
  /** Which cloud this is about. Azure when left out. */
  cloud?: Cloud
}): CostAlertMessage {
  const { anomaly } = input
  const cloud = input.cloud ?? 'azure'
  const name = sourceLabel(cloud, input.subscriptionId)
  const noun = SOURCE_NOUN[cloud]
  const day = dayLabel(anomaly.day)
  const cost = formatMoney(anomaly.cost, anomaly.currency)
  const typical = formatMoney(anomaly.typical, anomaly.currency)
  const title = `An unusual day of ${CLOUD_NAME[cloud]} spend: ${day}`
  const { lead, why } = describeAnomaly(anomaly, cloud)
  return {
    email: {
      subject: `[Talvext] ${title}`,
      text: [
        lead,
        ...(why ? [why] : []),
        '',
        `${noun}: ${name}`,
        `That day: ${cost}`,
        `A typical day: ${typical}`,
        '',
        `${CLOUD_NAME[cloud]} can restate a recent day as usage settles, so the final number may move a little.`,
        `See the days and the services behind it: ${input.costsUrl}`,
      ].join('\n'),
    },
    embed: {
      title,
      description: why ? `${lead} ${why}` : lead,
      color: DISCORD_CERT_WARNING_COLOR,
      fields: [
        { name: noun, value: name, inline: false },
        { name: 'That day', value: cost, inline: true },
        { name: 'A typical day', value: typical, inline: true },
      ],
      footer: { text: TALVEXT_FOOTER },
    },
  }
}

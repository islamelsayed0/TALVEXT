import { describe, expect, it } from 'vitest'

import {
  awsAccountKey,
  costsHero,
  parseAwsConnectForm,
  pickSource,
  subscriptionKey,
  summarizeCosts,
  unusualDaySentence,
  type DailyCostRow,
} from '@/app/dashboard/_costs/lib'
import { CLOUD_NAME, SOURCE_NOUN, sourceLabel } from '@/lib/cloud/words'

/**
 * What the cloud costs screen says once there are two clouds on it: which
 * sources it lists and in what order, what the address bar may hold, what
 * the AWS form accepts, and that every sentence names the cloud the numbers
 * came from. The Azure rules themselves are in tests/cloud-costs.test.ts and
 * are not repeated here.
 */

const TZ = 'America/New_York'
const NOW = Date.parse('2026-12-17T20:00:00Z')

const SUB_A = '11111111-aaaa-4111-8111-111111111111'
const SUB_OLD = '99999999-cccc-4999-8999-999999999999'
const ACCOUNT_A = '123456789012'
const ACCOUNT_B = '000011112222'
const ACCOUNT_OLD = '555566667777'

function row(day: string, total: number, services: Record<string, number> = {}): DailyCostRow {
  return { day, total_cost: total, currency: 'USD', by_service: services }
}

describe('the words for each cloud', () => {
  it('names a subscription and an account by their last four characters', () => {
    expect(sourceLabel('azure', SUB_A)).toBe('Subscription ending 1111')
    expect(sourceLabel('aws', ACCOUNT_A)).toBe('AWS account ending 9012')
    expect(sourceLabel('aws', ACCOUNT_A)).not.toContain(ACCOUNT_A)
  })

  it('has a name and a billing unit for both', () => {
    expect(CLOUD_NAME).toEqual({ azure: 'Azure', aws: 'AWS' })
    expect(SOURCE_NOUN).toEqual({ azure: 'Subscription', aws: 'Account' })
  })
})

describe('pickSource', () => {
  const nothing = { connected: [], withHistory: [] }

  it('has nothing to show for an org with nothing', () => {
    expect(pickSource({ azure: nothing, aws: nothing, wanted: '' })).toEqual({
      choices: [],
      selected: null,
    })
  })

  it('lists an AWS account the way it lists a subscription', () => {
    const { choices, selected } = pickSource({
      azure: nothing,
      aws: { connected: [ACCOUNT_A], withHistory: [ACCOUNT_A] },
      wanted: '',
    })
    expect(choices).toEqual([
      {
        cloud: 'aws',
        id: ACCOUNT_A,
        key: 'aws56789012',
        label: 'AWS account ending 9012',
        connected: true,
      },
    ])
    expect(selected?.id).toBe(ACCOUNT_A)
  })

  it('puts everything connected first, Azure then AWS, then what only has history', () => {
    const { choices, selected } = pickSource({
      azure: { connected: [SUB_A], withHistory: [SUB_OLD, SUB_A] },
      aws: { connected: [ACCOUNT_B, ACCOUNT_A], withHistory: [ACCOUNT_OLD, ACCOUNT_A, ACCOUNT_A] },
      wanted: '',
    })
    expect(choices.map((c) => [c.cloud, c.id, c.connected])).toEqual([
      ['azure', SUB_A, true],
      ['aws', ACCOUNT_B, true],
      ['aws', ACCOUNT_A, true],
      ['azure', SUB_OLD, false],
      ['aws', ACCOUNT_OLD, false],
    ])
    // An org that had Azure first keeps opening on Azure.
    expect(selected?.cloud).toBe('azure')
  })

  it('follows the address across clouds, and ignores a handle it does not know', () => {
    const input = {
      azure: { connected: [SUB_A], withHistory: [] },
      aws: { connected: [ACCOUNT_A], withHistory: [] },
    }
    expect(pickSource({ ...input, wanted: awsAccountKey(ACCOUNT_A) }).selected?.id).toBe(ACCOUNT_A)
    expect(pickSource({ ...input, wanted: subscriptionKey(SUB_A) }).selected?.id).toBe(SUB_A)
    expect(pickSource({ ...input, wanted: 'nope' }).selected?.id).toBe(SUB_A)
  })

  it('never puts the whole account id in the address, and marks the handle as AWS', () => {
    expect(awsAccountKey(ACCOUNT_A)).toBe('aws56789012')
    expect(awsAccountKey(ACCOUNT_A)).not.toContain(ACCOUNT_A)
    // A subscription handle is twelve hex characters; an account handle can
    // never be one.
    expect(awsAccountKey('111111111111')).not.toBe(subscriptionKey(SUB_A))
  })
})

describe('parseAwsConnectForm', () => {
  it('takes a role and reads the account out of it', () => {
    expect(
      parseAwsConnectForm({ roleArn: ' arn:aws:iam::123456789012:role/talvext-cost-reader ' }),
    ).toEqual({
      ok: true,
      value: {
        accountId: '123456789012',
        roleArn: 'arn:aws:iam::123456789012:role/talvext-cost-reader',
      },
    })
  })

  it('asks for the role when nothing was pasted', () => {
    expect(parseAwsConnectForm({ roleArn: '  ' })).toEqual({
      ok: false,
      error: 'Paste the role the last command printed.',
    })
  })

  it('says what a role looks like when the paste is something else', () => {
    for (const bad of [
      '999988887777',
      'my-own-role-name',
      'arn:aws:iam::999988887777:user/someone',
      'AKIAFAKEFAKEFAKEFAKE', // gitleaks:allow
    ]) {
      const parsed = parseAwsConnectForm({ roleArn: bad })
      expect(parsed.ok, bad).toBe(false)
      if (!parsed.ok) {
        expect(parsed.error).toBe(
          'That role does not look right. It looks like arn:aws:iam::123456789012:role/talvext-cost-reader.',
        )
        // What was pasted is never echoed back in the message.
        expect(parsed.error).not.toContain(bad)
      }
    }
  })
})

describe('costsHero for AWS', () => {
  const DAY = 24 * 60 * 60 * 1000
  const fresh = { kind: 'fresh' as const, at: '2026-12-17T11:02:00Z' }
  const none = summarizeCosts({ rows: [], nowMs: NOW, timeZone: TZ })
  const base = {
    entitled: true,
    connected: true,
    pull: fresh,
    summary: none,
    budgetSentence: null,
    nowMs: NOW,
    timeZone: TZ,
    cloud: 'aws' as const,
  }

  it('leads with the month the same way, and names AWS where it names a cloud', () => {
    const summary = summarizeCosts({ rows: [row('2026-12-01', 412.36)], nowMs: NOW, timeZone: TZ })
    const h = costsHero({ ...base, summary })
    expect(h.title).toBe('$412 this month')
    expect(h.subtitle).toBe('That is everything AWS has reported for December so far.')
  })

  it('never shows a zero for a month AWS has not reported yet', () => {
    const summary = summarizeCosts({
      rows: [row('2026-11-05', 9), row('2026-11-06', 11.5)],
      nowMs: NOW,
      timeZone: TZ,
    })
    const h = costsHero({ ...base, summary })
    expect(h.title).toBe('Nothing for December yet')
    expect(h.subtitle).toBe('AWS has not reported a cost for December yet. November came to $20.50.')
  })

  it('says it is waiting on AWS before the first pull', () => {
    const h = costsHero({ ...base, pull: { kind: 'waiting' } })
    expect(h.title).toBe('Waiting on AWS')
    expect(h.subtitle).toContain('A brand new account can take a day')
  })

  it('names the likely cause when the first pull was refused', () => {
    const h = costsHero({ ...base, pull: { kind: 'failed-first' } })
    expect(h.title).toBe('AWS said no')
    expect(h.subtitle).toContain('Cost Explorer has to be turned on once')
    expect(h.subtitle).toContain('tries again tomorrow')
  })

  it('does not call a connection healthy once AWS has stopped answering', () => {
    const since = new Date(NOW - 5 * DAY).toISOString()
    const h = costsHero({ ...base, pull: { kind: 'stale', since } })
    expect(h.title).toBe('AWS has gone quiet')
    expect(h.subtitle).toContain('AWS last answered on Dec 12')
  })

  it('says nothing was spent only while the answer is fresh', () => {
    expect(costsHero(base).subtitle).toBe(
      'AWS answered and reported no costs for November or December.',
    )
  })

  it('never says Azure on a page about AWS, in any state', () => {
    const since = new Date(NOW - 5 * DAY).toISOString()
    const summary = summarizeCosts({ rows: [row('2026-12-01', 5)], nowMs: NOW, timeZone: TZ })
    for (const input of [
      base,
      { ...base, summary },
      { ...base, pull: { kind: 'waiting' as const } },
      { ...base, pull: { kind: 'failed-first' as const } },
      { ...base, pull: { kind: 'stale' as const, since } },
      { ...base, connected: false, pull: null, summary: null },
      { ...base, entitled: false, connected: false, pull: null, summary: null },
    ]) {
      const h = costsHero(input)
      expect(`${h.title} ${h.subtitle}`).not.toContain('Azure')
      if (h.accent) expect(h.title).toContain(h.accent)
    }
  })

  it('invites either cloud when nothing is connected or selected yet', () => {
    const h = costsHero({ ...base, cloud: null, connected: false, pull: null, summary: null })
    expect(h.title).toBe('See what your cloud costs')
    expect(h.title).toContain(h.accent!)
    expect(h.subtitle).toContain('Connect Azure or AWS')

    const plan = costsHero({ ...base, cloud: null, entitled: false, connected: false, pull: null, summary: null })
    expect(plan.title).toBe('Cloud costs')
    expect(plan.subtitle).toContain('Azure and AWS')
  })
})

describe('an unusual day on AWS', () => {
  it('is described in the same sentence as Azure, with the right name', () => {
    const rows = []
    for (let d = 1; d <= 16; d++) {
      rows.push(
        row(`2026-12-${String(d).padStart(2, '0')}`, d === 16 ? 60 : 25, {
          'Amazon Elastic Compute Cloud': d === 16 ? 50 : 15,
          'Amazon Simple Storage Service': 10,
        }),
      )
    }
    expect(unusualDaySentence(rows, NOW, 'aws')).toBe(
      'AWS cost $60.00 on Dec 16. A typical day in the two weeks before was $25.00. Most of the rise came from Amazon Elastic Compute Cloud.',
    )
  })
})

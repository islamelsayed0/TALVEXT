import { readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'

import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

import { ACCESSIBILITY } from '@/app/(legal)/_content/accessibility'
import { PRIVACY, PROCESSORS } from '@/app/(legal)/_content/privacy'
import { TERMS, TERMS_EFFECTIVE } from '@/app/(legal)/_content/terms'
import { markdownPlainText, type MarkdownBlock } from '@/lib/articles/markdown'
import { HISTORY_LIMIT } from '@/lib/chat/engine'
import { MAX_GROUNDING_ARTICLES } from '@/lib/chat/retrieval'
import { HEATMAP_DAYS, INCIDENT_DAYS } from '@/lib/db/status-page'
import {
  documentBlocks,
  findPlaceholders,
  type LegalDocument,
} from '@/lib/legal/documents'
import { RECOVERY_RETENTION_DAYS } from '@/lib/db/subscription-cancellations'
import { RETENTION_DAYS } from '@/lib/monitoring/retention'
import { SLACK_HOST } from '@/lib/notifications/slack'
import { DocumentPage } from '@/app/(legal)/ui'

/**
 * The legal pages' house rules, held the same way the landing page holds its
 * copy rules.
 *
 * Two of these are load bearing.
 *
 * The placeholder inventory: a legal document ships with square bracket blanks
 * and every one has to be filled before it means anything, so the exact set is
 * written down. All three documents are currently filled, so every list is
 * empty; pasting a new draft that carries blanks fails this suite rather than
 * shipping quietly.
 *
 * The transparency note: both documents disclose that they have not yet been
 * reviewed by an attorney, and that note renders on the public page. Deleting
 * it is a decision for whoever has actually had a lawyer read these, so the
 * test refuses to let it disappear as a side effect of an edit, and checks the
 * admission rather than just the label.
 *
 * Since the 2026-12-27 revision the terms and the privacy policy are no
 * longer a paste. They are written in the repo against the code, which adds
 * a third kind of rule, held in the second describe block below: what the
 * pages must say (an AI section, New York law, renewal and cancellation, the
 * school data position, breach notice), what they must not say (a feature
 * that is not built, a certification, a review that did not happen), and
 * that every outside service the code reaches is named on the privacy page.
 */

const DOCUMENTS: Array<[string, LegalDocument]> = [
  ['terms', TERMS],
  ['privacy', PRIVACY],
  ['accessibility', ACCESSIBILITY],
]

/**
 * Placeholders still open, per document. Update only when a blank is genuinely
 * filled or a new draft is pasted in, and say so in the pull request.
 */
const OPEN_PLACEHOLDERS: Record<string, string[]> = {
  terms: [],
  privacy: [],
  accessibility: [],
}

/** Collapse whitespace so a formatting change is not read as a wording change. */
const words = (s: string) => s.replace(/\s+/g, ' ').trim()

describe('legal documents', () => {
  it.each(DOCUMENTS)('%s has a title and a description', (_name, doc) => {
    expect(doc.title.trim()).not.toBe('')
    expect(doc.description.trim()).not.toBe('')
  })

  it.each(DOCUMENTS)(
    '%s carries exactly the placeholders we accepted',
    (name, doc) => {
      expect(findPlaceholders(doc.source)).toEqual(OPEN_PLACEHOLDERS[name])
    },
  )

  it.each(DOCUMENTS)('%s parses into blocks the page can render', (_name, doc) => {
    expect(documentBlocks(doc).length).toBeGreaterThan(0)
  })

  it.each(DOCUMENTS)('%s renders no unfilled blanks to a reader', (_name, doc) => {
    // Belt and braces on the inventory above: whatever the parser produces,
    // the words a visitor actually sees carry no bracketed blank.
    expect(markdownPlainText(documentBlocks(doc))).not.toMatch(
      /\[[A-Z0-9][A-Z0-9 /&]*\]/,
    )
  })

  it('keeps the transparency note on both drafted documents', () => {
    for (const doc of [TERMS, PRIVACY]) {
      const quote = documentBlocks(doc).find((b) => b.kind === 'blockquote')
      expect(quote, `${doc.title} has the note as a blockquote`).toBeDefined()
      const text = markdownPlainText([quote!])
      expect(text).toContain('Transparency note:')
      // The disclosure itself, not just the label. A note that kept the
      // heading and lost the admission would pass a looser check. The two
      // documents differ only in agreement: terms "have", policy "has".
      expect(text).toMatch(/ha(ve|s) not yet been reviewed by an attorney/)
      expect(text).toContain('prepared with AI assistance')
    }
  })

  it('numbers the terms sections without skipping a heading level', () => {
    // The shared parser starts # at h2 for articles, so without the shift in
    // documentBlocks these would land at h3 under the page h1 and leave a hole
    // in the heading order.
    const headings = documentBlocks(TERMS).filter((b) => b.kind === 'heading')
    expect(headings.length).toBeGreaterThan(20)
    for (const h of headings) expect(h.level).toBe(2)
    expect(markdownPlainText([headings[0]])).toBe('1. The Service')
    expect(markdownPlainText([headings[headings.length - 1]])).toBe('Contact')
  })

  it('keeps the accessibility statement exactly as supplied', () => {
    expect(ACCESSIBILITY.title).toBe('Accessibility at Talvext')
    expect(ACCESSIBILITY.source).toBe(
      `Talvext is committed to making our platform usable by as many people as possible, including people with disabilities. We aim to conform to the Web Content Accessibility Guidelines (WCAG) 2.2 Level AA.

Our platform is designed and tested with keyboard navigation, screen reader compatibility, visible focus indicators, and sufficient color contrast in mind. Status information is always conveyed by text and icons, never by color alone. Accessibility is an ongoing effort, and some portions of the platform may not yet fully conform. We review accessibility as part of every release.

If you encounter an accessibility barrier, need assistance, or would like to request an accommodation, contact us at islamelsayed02@gmail.com. We will make reasonable efforts to provide the information or functionality you need through an alternative method, and we welcome feedback that helps us improve.

This statement was last reviewed on August 3, 2026.`,
    )
  })

  it('keeps the load bearing clauses word for word', () => {
    // The clauses most likely to be "tidied" by a well meaning edit: the
    // parties, the all caps disclaimers, the PHI prohibition, the liability
    // cap, and governing law. These survived the 2026-12-27 revision
    // unchanged, on purpose, and a later revision has to keep them or change
    // this list knowingly.
    const terms = words(TERMS.source)
    for (const clause of [
      'These Terms of Service (the "Terms") are a binding agreement between you and Islam Elsayed, doing business as Talvext',
      'Talvext is not a HIPAA covered entity or business associate by default and does not sign a BAA unless expressly agreed in a separate written document.',
      'THE SERVICE, INCLUDING ALL AI FEATURES, OUTPUT, AND SECURITY MEASURES, IS PROVIDED "AS IS" AND "AS AVAILABLE" WITHOUT WARRANTIES OF ANY KIND',
      'WILL NOT EXCEED THE GREATER OF (i) THE AMOUNTS YOU PAID US FOR THE SERVICE IN THE TWELVE MONTHS PRECEDING THE EVENT GIVING RISE TO THE CLAIM, OR (ii) ONE HUNDRED US DOLLARS ($100).',
      'These Terms are governed by the laws of the State of New York',
    ]) {
      expect(terms, `terms clause missing: ${clause.slice(0, 48)}`).toContain(
        clause,
      )
    }

    const privacy = words(PRIVACY.source)
    for (const clause of [
      'We do not sell personal information and we do not use your content to train AI models.',
      'Do not submit sensitive personal information, and never submit protected health information, to AI features.',
      'We are based in the United States and process data in the United States.',
    ]) {
      expect(privacy, `privacy clause missing: ${clause.slice(0, 48)}`).toContain(
        clause,
      )
    }
  })

  it.each(DOCUMENTS)('%s renders one h1 and a heading order with no hole in it', (_name, doc) => {
    // CLAUDE.md accessibility rule 11, checked on the markup the page really
    // produces: the title is the only h1, and no heading skips a level.
    const html = renderToStaticMarkup(
      DocumentPage({ title: doc.title, blocks: documentBlocks(doc) }),
    )
    const levels = [...html.matchAll(/<h([1-6])\b/g)].map((m) => Number(m[1]))
    expect(levels[0]).toBe(1)
    expect(levels.filter((level) => level === 1)).toHaveLength(1)
    for (let i = 1; i < levels.length; i++) {
      expect(levels[i] - levels[i - 1]).toBeLessThanOrEqual(1)
    }
    // Nothing of the markdown source leaks through as raw markers.
    const text = html.replace(/<[^>]+>/g, ' ')
    expect(text).not.toContain('**')
    expect(text).not.toMatch(/(^|\s)##\s/)
  })

  it('keeps the no hyphen rule in titles and descriptions', () => {
    for (const [, doc] of DOCUMENTS) {
      expect(doc.title).not.toMatch(/-/)
      expect(doc.description).not.toMatch(/-/)
    }
  })

  it.each(DOCUMENTS)('%s has no hyphen between letters anywhere a reader sees', (_name, doc) => {
    // The house rule (CLAUDE.md): no hyphens in user facing copy. A compound
    // is rewritten or takes an en dash. This reads the words as rendered, so
    // the markers the parser consumes do not count.
    const seen = `${doc.title}\n${doc.description}\n${rendered(doc)}`
    const offending = seen.match(/\S*[A-Za-z]-[A-Za-z]\S*/g) ?? []
    expect(offending).toEqual([])
  })

  it('has no hyphen of any kind in the terms or the privacy policy', () => {
    // Stricter than the rule above, and affordable because both documents
    // are written here: statute numbers such as 899–aa and 2–d take an en
    // dash, so there is no legitimate hyphen left to allow.
    for (const doc of [TERMS, PRIVACY]) {
      const lines = rendered(doc).split('\n').filter((line) => line.includes('-'))
      expect(lines, `${doc.title} renders a hyphen`).toEqual([])
    }
  })
})

/** The words a visitor reads, one block per line. */
function rendered(doc: LegalDocument): string {
  return documentBlocks(doc)
    .map((block) => markdownPlainText([block]))
    .join('\n')
}

/** The rendered words of one section: from the heading that matches up to the
 * next heading. Throws when the section is missing, which is the failure a
 * "this page has a section about X" test exists to report. */
function section(doc: LegalDocument, heading: RegExp): string {
  const blocks = documentBlocks(doc)
  const isHeading = (b: MarkdownBlock) => b.kind === 'heading'
  const start = blocks.findIndex((b) => isHeading(b) && heading.test(markdownPlainText([b])))
  if (start === -1) throw new Error(`${doc.title} has no section matching ${heading}`)
  const rest = blocks.slice(start + 1)
  const end = rest.findIndex(isHeading)
  return markdownPlainText(end === -1 ? rest : rest.slice(0, end)).replace(/\s+/g, ' ')
}

describe('what the terms and the privacy policy must say', () => {
  it('keeps the not yet reviewed notice exactly as the decision wrote it', () => {
    // docs/DECISIONS.md 2026-08-03 quotes the notice and 2026-08-07 says it
    // "stays exactly as written until a review actually happens". Exact
    // strings, so a softened notice fails as surely as a missing one.
    const note = (doc: LegalDocument) =>
      markdownPlainText([documentBlocks(doc).find((b) => b.kind === 'blockquote')!])
    expect(note(TERMS)).toBe(
      'Transparency note: These terms were prepared with AI assistance and have not yet been reviewed by an attorney. They are the agreement that governs use of the Service while it is free, and they will be updated when professional review is complete.',
    )
    expect(note(PRIVACY)).toBe(
      'Transparency note: This policy was prepared with AI assistance and has not yet been reviewed by an attorney. It describes our actual practices while the Service is free, and it will be updated when professional review is complete.',
    )
    // And the notice comes before any section, where a reader meets it first.
    for (const doc of [TERMS, PRIVACY]) {
      const kinds = documentBlocks(doc).map((b) => b.kind)
      expect(kinds.indexOf('blockquote')).toBeLessThan(kinds.indexOf('heading'))
    }
  })

  it('never claims a review, a certification, or a compliance it cannot show', () => {
    for (const doc of [TERMS, PRIVACY]) {
      const text = rendered(doc)
      // The only sentence about attorney review is the admission in the note.
      expect(text.match(/reviewed by/g) ?? []).toHaveLength(1)
      expect(text).not.toMatch(
        /SOC ?2|ISO ?27001|HIPAA compliant|GDPR compliant|FERPA compliant|COPPA compliant|we comply with|fully compliant|bank grade|military grade/i,
      )
    }
  })

  it('never describes a feature the product does not have', () => {
    // Two sentences of the August draft were false and came out: alerts by
    // SMS (the channels are email, Discord and Slack) and "export your data"
    // (there is no export tool). Neither may drift back in.
    for (const doc of [TERMS, PRIVACY]) {
      const text = rendered(doc)
      expect(text).not.toMatch(/\bSMS\b|text message/i)
      expect(text).not.toMatch(/export your data/i)
    }
  })

  it('gives the terms an AI section that says what the assistant is', () => {
    const ai = section(TERMS, /^4\. AI Features/)
    for (const phrase of [
      // An automated system, not a person, and nobody checks the answer first.
      'not a person',
      'you are communicating with software, not with a human',
      'no person reviews an answer before you see it',
      // Generated, can be wrong, not professional advice.
      'may be inaccurate, incomplete, biased, outdated, or misleading',
      'Output is not professional advice of any kind',
      // Whose key, and who pays for it.
      'Customer Key',
      'all usage, charges, rate limits, and billing incurred with the AI Provider through that key',
      // Acceptable use.
      'try to make it reveal its instructions',
      'try to get around its limits',
      // No significant automated decision about a person.
      'legal or similarly significant effect on a person',
      // No training by Talvext, and no promise for the provider.
      'We do not use Customer Content, Input, or Output to train or fine tune AI models',
      'we make no promise on its behalf',
      // Conversations are a workplace record.
      'Admins of your organization can read every conversation',
    ]) {
      expect(ai, `terms AI section missing: ${phrase}`).toContain(phrase)
    }
  })

  it('gives the privacy policy an AI section that says where a question goes', () => {
    const ai = section(PRIVACY, /^3\. AI Features/)
    for (const phrase of [
      'not a person',
      'Its answers can be wrong',
      // What leaves Talvext.
      'your message;',
      'earlier messages from the same conversation',
      'a short excerpt of up to three',
      'We do not add your name, your email address, or your organization\'s name',
      // Which provider, under whose key.
      'Anthropic, OpenAI, or Google',
      'under your organization\'s own account',
      'under a Talvext account',
      'we make no promise on its behalf',
      // What is kept, and who can read it.
      'token counts',
      'Admins of your organization can read every conversation',
      // No model of our own, and no filtering we do not have.
      'We do not train or fine tune any model',
      'We do not run automated content filters',
    ]) {
      expect(ai, `privacy AI section missing: ${phrase}`).toContain(phrase)
    }
  })

  it('names New York as the governing law and its courts as the venue', () => {
    const law = section(TERMS, /Governing Law$/)
    expect(law).toContain('These Terms are governed by the laws of the State of New York')
    expect(law).toContain('the state or federal courts located in New York County, New York')
    // A consumer keeps what their home law does not let them sign away.
    expect(law).toContain('nothing in this Section takes away any protection of that law that cannot be waived by agreement')
  })

  it('states the renewal and the way out together, in bold', () => {
    // New York General Business Law 527 and 527–a set the standard for a
    // renewing subscription: the renewal said clearly and conspicuously, and
    // an online way to cancel. The two sentences are bold in the source so
    // they stand out from the text around them.
    const src = TERMS.source
    expect(src).toContain(
      '**A paid plan renews automatically at the end of each monthly term. Your payment method is charged the then current price for the next month, every month, until you cancel.**',
    )
    expect(src).toMatch(/\*\*An admin of your organization can cancel online at any time from the Billing page in Settings[^*]*\*\*/)
    const fees = section(TERMS, /^9\. Fees/)
    expect(fees).toContain('You do not need to contact us')
    expect(fees).toContain('You keep the plan until the end of the month you have already paid for')
  })

  it('says what a waived organization is on when its paid plan ends', () => {
    // Sections 9.4 and 9.8 said a canceled or unpaid organization "returns to
    // the free plan", with no exception. An organization whose plan is
    // waived does not: the resolver gives it the better of what it pays for
    // and what it was granted (docs/DECISIONS.md 2026-12-27 and 2026-12-28).
    const fees = section(TERMS, /^9\. Fees/)
    expect(fees).toContain(
      'After that the organization returns to the free plan. The one exception is an organization whose plan we have waived: while that waiver is in force, it stays on the waived plan.',
    )
    expect(fees).toContain(
      'If payment still fails and the subscription is canceled, the organization returns to the free plan, unless we have waived a plan for it and that waiver is still in force.',
    )
    // Every "returns to the free plan" in the section carries its exception.
    expect(fees.match(/returns to the free plan/g)).toHaveLength(2)
  })

  it('says deleting an organization cancels its paid plan, and what happens when that fails', () => {
    // True because the cancellation is written down before Stripe is asked
    // and asked again daily until it is done (migration 036). "Cancels" on
    // its own was a promise one failed call could break.
    const ending = section(TERMS, /^20\. Suspension and Termination$/)
    expect(ending).toContain(
      'Deleting an organization cancels its paid plan. We ask Stripe to cancel it at once, and if that does not go through we keep asking until it does.',
    )
    expect(ending).toContain('no refund is given for the month already paid for')
  })

  it('keeps the disclaimer and the liability limit conspicuous', () => {
    // Capitals and bold are what set these apart from the surrounding text.
    // Every paragraph of both sections, after the plain summary, is bold.
    const blocks = documentBlocks(TERMS)
    for (const heading of [/^17\. Disclaimer of Warranties$/, /^18\. Limitation of Liability$/]) {
      const start = blocks.findIndex(
        (b) => b.kind === 'heading' && heading.test(markdownPlainText([b])),
      )
      expect(start, `${heading}`).toBeGreaterThan(-1)
      const body: MarkdownBlock[] = []
      for (const b of blocks.slice(start + 1)) {
        if (b.kind === 'heading') break
        body.push(b)
      }
      // body[0] is the "In short" summary; the operative text follows.
      const operative = body.slice(1)
      expect(operative.length).toBeGreaterThan(0)
      for (const b of operative) {
        expect(b.kind).toBe('paragraph')
        if (b.kind !== 'paragraph') continue
        expect(b.inlines.every((n) => n.kind === 'strong' || n.text.trim() === '')).toBe(true)
        // The clause markers, (a) and (i), are lower case by convention.
        const text = markdownPlainText([b]).replace(/\((?:[a-d]|i{1,3})\)/g, '')
        expect(text).toBe(text.toUpperCase())
      }
    }
  })

  it('takes a position on school and student data on both pages', () => {
    const terms = section(TERMS, /^8\. Schools and Student Data$/)
    expect(terms).toContain('do not put student education records or personally identifiable student information into the Service')
    expect(terms).toContain('these Terms are not a data privacy agreement under New York Education Law section 2–d')
    expect(terms).toContain('contact us before you use it')
    expect(terms).toContain('not directed to children under 13')

    const privacy = section(PRIVACY, /^11\. Children and Schools$/)
    expect(privacy).toContain('Accounts are for school staff, not for students')
    expect(privacy).toContain('New York Education Law section 2–d')
    expect(privacy).toContain('not directed to children under 13')
    expect(privacy).toContain('We do not knowingly collect personal information from anyone under 18')
  })

  it('commits to breach notice as the law requires, and names the New York statute', () => {
    expect(section(TERMS, /^5\. Customer Content/)).toContain(
      'as required by applicable law, including New York General Business Law section 899–aa',
    )
    const security = section(PRIVACY, /^8\. Security and Breach Notice$/)
    expect(security).toContain('as required by applicable law')
    expect(security).toContain('New York General Business Law sections 899–aa and 899–bb')
    // The safeguards named are the ones the code has.
    for (const safeguard of ['row level security', 'AES 256 GCM', 'HTTPS', 'audit log']) {
      expect(security).toContain(safeguard)
    }
  })

  it('dates both documents the same day, and that day is the version on record', () => {
    const [year, month, day] = TERMS_EFFECTIVE.split('-').map(Number)
    const human = new Intl.DateTimeFormat('en-US', {
      timeZone: 'UTC',
      year: 'numeric',
      month: 'long',
      day: 'numeric',
    }).format(new Date(Date.UTC(year, month - 1, day)))
    // Written out here, not worked out, so a revision has to change this
    // line too. Any well formed date used to pass.
    expect(human).toBe('December 27, 2026')
    for (const doc of [TERMS, PRIVACY]) {
      expect(doc.source).toContain(`**Effective date:** ${human}`)
      expect(doc.source).toContain('**Last updated:** December 27, 2026')
    }
  })

  it('has exactly the sections it is meant to have, in order', () => {
    // Other tests find a section by its heading and would pass with a
    // different section missing. These are the whole lists.
    const headings = (doc: LegalDocument) =>
      documentBlocks(doc)
        .filter((b) => b.kind === 'heading')
        .map((b) => markdownPlainText([b]).trim())
    expect(headings(TERMS)).toEqual([
      '1. The Service',
      '2. Eligibility, Accounts, and Organizations',
      '3. Monitoring, Alerts, and Incident Data',
      '4. AI Features and Bring Your Own Key (BYOK)',
      '5. Customer Content, Data, and Security',
      '6. Acceptable Use',
      '7. Prohibited Data; No PHI Without a BAA',
      '8. Schools and Student Data',
      '9. Fees, Payment, and Automatic Renewal',
      '10. Beta and Early Access',
      '11. Intellectual Property',
      '12. Copyright Complaints (DMCA)',
      '13. Outside Services',
      '14. Accessibility',
      '15. Communications and Alert Delivery',
      '16. Privacy',
      '17. Disclaimer of Warranties',
      '18. Limitation of Liability',
      '19. Indemnification',
      '20. Suspension and Termination',
      '21. Dispute Resolution; Governing Law',
      '22. General',
      'Contact',
    ])
    expect(headings(PRIVACY)).toEqual([
      '1. Information We Collect',
      '2. How We Use Information',
      '3. AI Features',
      '4. How We Share Information',
      '5. Cookies and Tracking',
      '6. Status Pages',
      '7. Data Retention and Deletion',
      '8. Security and Breach Notice',
      '9. Your Rights and Choices',
      '10. International Transfers',
      '11. Children and Schools',
      '12. Changes to This Policy',
      'Contact',
    ])
  })
})

describe('the numbers on the privacy page are the numbers in the code', () => {
  // The phrase checks above would keep passing if a constant moved and the
  // page did not. These read the constants themselves, so changing one
  // without changing the sentence beside it fails here.

  /** Small counts are spelled out in the copy; larger ones are digits. */
  const spelled = (n: number) =>
    ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'][n] ??
    String(n)

  it('states how much of a conversation is sent to the AI provider', () => {
    const ai = section(PRIVACY, /^3\. AI Features/)
    expect(ai).toContain(
      `earlier messages from the same conversation, up to the last ${HISTORY_LIMIT};`,
    )
    // The title and the category travel with each excerpt (composeGrounding).
    expect(ai).toContain(
      `the title, the category, and a short excerpt of up to ${spelled(MAX_GROUNDING_ARTICLES)} of your organization's published help documents`,
    )
  })

  it('states how far back the public status page reaches', () => {
    const status = section(PRIVACY, /^6\. Status Pages$/)
    expect(status).toContain(`daily uptime for the last ${HEATMAP_DAYS} days`)
    // The page prints when an outage started and how long it lasted, not
    // the time it ended.
    expect(status).toContain(
      `when each outage in the last ${INCIDENT_DAYS} days started and how long it lasted`,
    )
    // The two windows belong to the page's query, not to the database rule
    // behind it (migration 011 has no date bound), and the page says so.
    expect(status).toContain('Older history of the same kind')
    expect(status).toContain('it is public too')
  })

  it('states how long raw check results are kept', () => {
    const retention = section(PRIVACY, /^7\. Data Retention and Deletion$/)
    expect(retention).toContain(
      `Raw results of monitor checks are deleted by a scheduled job once they are ${RETENTION_DAYS} days old.`,
    )
  })

  it('states the two identifiers that outlive a deleted organization, and for how long', () => {
    // "Its records in our database are deleted with it" stopped being the
    // whole truth with migration 036: two identifiers are kept so that
    // billing stops cleanly. The page says which and for how long, and the
    // number is the one the scheduled job uses.
    const retention = section(PRIVACY, /^7\. Data Retention and Deletion$/)
    expect(retention).toContain(
      `Two identifiers are kept a little longer so that billing stops cleanly: the organization's account identifier, for ${RECOVERY_RETENTION_DAYS} days, and Stripe's identifier for a paid plan we still have to cancel, until ${RECOVERY_RETENTION_DAYS} days after it is canceled.`,
    )
  })
})

describe('every outside service the code reaches is named on the privacy page', () => {
  const ROOT = path.resolve(__dirname, '..')

  /** The page's own evidence list. Left out of the scan below, so that an
   * entry there can never count as proof of itself. */
  const PRIVACY_SOURCE = path.join('src', 'app', '(legal)', '_content', 'privacy.ts')

  function walk(dir: string, out: string[] = []): string[] {
    for (const name of readdirSync(path.join(ROOT, dir))) {
      const rel = path.join(dir, name)
      if (statSync(path.join(ROOT, rel)).isDirectory()) walk(rel, out)
      else if (/\.tsx?$/.test(name)) out.push(rel)
    }
    return out
  }

  /** Every outside host written in src: anything after https://, plus AWS
   * endpoints and the Discord and Slack webhook hosts, which the code holds
   * as bare host names. */
  function hostsInSource(): Map<string, string> {
    const found = new Map<string, string>()
    for (const file of walk('src')) {
      if (file === PRIVACY_SOURCE) continue
      const source = readFileSync(path.join(ROOT, file), 'utf8')
      const patterns = [
        /https:\/\/([a-z0-9][a-z0-9.-]*\.[a-z]{2,})/gi,
        /['"`]([a-z0-9][a-z0-9.-]*\.amazonaws\.com)['"`]/gi,
        // Discord's two webhook hosts, which the URL check holds as bare
        // names. discordapp.com is the older one and is still accepted.
        /['"`]((?:[a-z0-9-]+\.)?discord(?:app)?\.com)['"`]/gi,
        // Slack's webhook host, which the address check holds as a bare name.
        /['"`]((?:[a-z0-9-]+\.)*slack\.com)['"`]/gi,
      ]
      for (const pattern of patterns) {
        for (const match of source.matchAll(pattern)) {
          const host = match[1].toLowerCase()
          if (!found.has(host)) found.set(host, file)
        }
      }
    }
    return found
  }

  /** Runtime packages that talk to nobody: the framework and its runtime. */
  const NOT_A_SERVICE: Record<string, string> = {
    next: 'the framework',
    react: 'the UI runtime',
    'react-dom': 'the UI runtime',
    'server-only': 'a build time guard, no code at run time',
  }

  /** Hosts written in src that no customer data is sent to. */
  const NOT_A_DATA_FLOW: Record<string, string> = {
    'talvext.com': 'our own site',
    'github.com': 'a link to the public source on the landing page',
    'example.com': 'a placeholder in example copy',
    'store.example.com': 'a placeholder in example copy',
  }

  /**
   * Outside services that hold something of ours and leave no trace in src
   * or package.json, so the two scans above can never find them. Kept by
   * hand: add a line when such a service is taken on, and the page has to
   * name it before this passes.
   */
  const NO_CODE_FOOTPRINT: ReadonlyArray<{ service: string; holds: string; pageSays: string }> = [
    {
      service: 'GitHub',
      holds:
        'the source, the CI runs, the watcher workflow, and SUPABASE_DB_URL as a repository secret for the migration check',
      pageSays: 'GitHub holds our source code and runs our automated checks',
    },
    {
      service: 'GitHub, the database credential',
      holds: 'see above; the credential is the part a reader most needs to know',
      pageSays: 'It also holds a credential for the database',
    },
    {
      service: 'the outside scheduler (cron-job.org)',
      holds:
        'CRON_SECRET and the sweep address. Its own name carries a hyphen, which the house rule keeps off this page, so it is named by what it does',
      pageSays: 'An outside scheduler starts our monitoring checks',
    },
  ]

  const claimedPackages = new Set(PROCESSORS.flatMap((p) => p.evidence.packages ?? []))
  const claimedHosts = new Set(PROCESSORS.flatMap((p) => p.evidence.hosts ?? []))

  it('prints every processor in the sharing section, with what it receives', () => {
    const sharing = section(PRIVACY, /^4\. How We Share Information$/)
    expect(PROCESSORS.length).toBeGreaterThan(0)
    for (const p of PROCESSORS) {
      expect(sharing, `privacy page does not name ${p.name}`).toContain(`${p.name} (${p.role}). ${p.receives}`)
    }
  })

  it('names the services that have no footprint in the code', () => {
    const sharing = section(PRIVACY, /^4\. How We Share Information$/)
    for (const { service, pageSays } of NO_CODE_FOOTPRINT) {
      expect(sharing, `privacy page does not name ${service}`).toContain(pageSays)
    }
  })

  it('says that our own error reports go to Discord whatever an admin has set', () => {
    // OPS_DISCORD_WEBHOOK (src/lib/ops/report.ts) is platform level. Discord
    // is listed as a service an admin turns on, so without this sentence the
    // page would say Discord receives nothing until an admin acts.
    const sharing = section(PRIVACY, /^4\. How We Share Information$/)
    expect(sharing).toContain('Our own error reports also go to Discord, whatever your organization has set up')
    expect(sharing).toContain('we send a report to a private Discord channel that only we read')
    expect(sharing).toContain("Stripe's identifier for that subscription")
  })

  it('names Slack by the one host the sender can reach, and only when an admin sets it', () => {
    // The Slack sender refuses every host but SLACK_HOST, so that constant is
    // the whole of what Slack can receive from us. Unlike Discord, nothing of
    // our own goes there: the entry must not borrow Discord's second sentence.
    const slack = PROCESSORS.find((p) => p.name === 'Slack')
    expect(slack, 'the privacy page does not list Slack').toBeDefined()
    expect(slack!.when).toBe('optional')
    expect(slack!.evidence.hosts).toEqual([SLACK_HOST])
    expect(slack!.receives).toContain('only if an admin adds a Slack webhook address')
    expect(slack!.receives).not.toMatch(/error reports/i)
  })

  it('claims every runtime dependency that reaches an outside service', () => {
    const pkg = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8')) as {
      dependencies: Record<string, string>
    }
    const unclaimed = Object.keys(pkg.dependencies).filter(
      (name) => !claimedPackages.has(name) && !(name in NOT_A_SERVICE),
    )
    // A new runtime dependency lands here until it is either listed as a
    // processor in _content/privacy.ts or recorded above as talking to nobody.
    expect(unclaimed).toEqual([])
  })

  it('claims every outside host the source names', () => {
    const unclaimed = [...hostsInSource()]
      .filter(([host]) => !claimedHosts.has(host) && !(host in NOT_A_DATA_FLOW))
      .map(([host, file]) => `${host} (first seen in ${file})`)
    // A new outside host lands here until the processor it belongs to is
    // listed in _content/privacy.ts, which puts it on the privacy page.
    expect(unclaimed).toEqual([])
  })

  it('lists no processor the code does not actually reach', () => {
    const pkg = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8')) as {
      dependencies: Record<string, string>
    }
    const hosts = hostsInSource()
    for (const p of PROCESSORS) {
      const evidence = [...(p.evidence.packages ?? []), ...(p.evidence.hosts ?? [])]
      expect(evidence.length, `${p.name} has no evidence`).toBeGreaterThan(0)
      for (const name of p.evidence.packages ?? []) {
        expect(pkg.dependencies[name], `${p.name}: ${name} is not a dependency`).toBeDefined()
      }
      for (const host of p.evidence.hosts ?? []) {
        expect(hosts.has(host), `${p.name}: ${host} is not in src`).toBe(true)
      }
    }
    // And the allowlists cannot rot either.
    for (const name of Object.keys(NOT_A_SERVICE)) {
      expect(pkg.dependencies[name], `${name} is allowlisted but not a dependency`).toBeDefined()
    }
    for (const host of Object.keys(NOT_A_DATA_FLOW)) {
      expect(hosts.has(host), `${host} is allowlisted but not in src`).toBe(true)
    }
  })
})

describe('findPlaceholders', () => {
  it('finds bracketed blanks in order, without repeats', () => {
    expect(
      findPlaceholders('Write to [SUPPORT EMAIL] before [DATE]. Again [DATE].'),
    ).toEqual(['[SUPPORT EMAIL]', '[DATE]'])
  })

  it('ignores ordinary bracketed prose and markdown links', () => {
    expect(findPlaceholders('the party [as defined above] agrees')).toEqual([])
    expect(findPlaceholders('see the [Privacy Policy](/privacy)')).toEqual([])
    // A link whose text is shaped like a placeholder is still a link.
    expect(findPlaceholders('[TERMS](/terms)')).toEqual([])
  })
})

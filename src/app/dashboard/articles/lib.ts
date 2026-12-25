import type { StatusTone } from '@/components/status-mark'
import type { ArticleStatus } from '@/lib/db/types'

/**
 * The Library screens, as pure logic: what each headline may claim, how a
 * row describes its document, and what the publish and delete steps say.
 * No data access here; the pages fetch and this decides.
 *
 * "Library" is the admin's word (the menu item). Staff read the same
 * documents under "Documents", and their wording lives beside their pages.
 */

export type LibraryHeadline = {
  title: string
  /** The words the headline turns on, always a piece of the title, or null. */
  accent: string | null
  subtitle: string
}

const DOCUMENTS = (n: number) => (n === 1 ? 'One document' : `${n} documents`)
const DRAFTS = (n: number) => (n === 1 ? 'One draft' : `${n} drafts`)

/**
 * The top of the Library. Drafts lead, because a draft is the one thing here
 * that is waiting on the admin. The counts are of the whole library, so the
 * headline does not change while a filter is on.
 */
export function libraryHeadline(input: {
  total: number
  drafts: number
}): LibraryHeadline {
  const total = Math.max(0, input.total)
  const drafts = Math.min(Math.max(0, input.drafts), total)
  const published = total - drafts
  if (total === 0) {
    return {
      title: 'The library is empty',
      accent: 'empty',
      subtitle:
        'Write a guide here and your staff can read it under Documents.',
    }
  }
  if (drafts > 0) {
    const accent = DRAFTS(drafts)
    return {
      title: `${accent} in the library`,
      accent,
      subtitle:
        published === 0
          ? 'Nothing is published yet, so staff cannot read anything. Open a draft and publish it when it is ready.'
          : `Staff can read ${published} of your ${total} documents. A draft stays private to admins until you publish it.`,
    }
  }
  const accent = DOCUMENTS(total)
  return {
    title: `${accent} in the library`,
    accent,
    subtitle:
      total === 1
        ? 'It is published. Staff can read it under Documents.'
        : 'All of them are published. Staff can read them under Documents.',
  }
}

/** The heading over the list: what the rows under it are. */
export function listTitle(input: { category: string; q: string }): string {
  const category = input.category.trim()
  const q = input.q.trim()
  if (category && q) return `${category}, titles with “${q}”`
  if (q) return `Titles with “${q}”`
  if (category) return category
  return 'Every document'
}

/** The category a document sits in, as readers see it grouped. */
export function categoryLabel(category: string | null): string {
  return category?.trim() || 'General'
}

/** Who a document is for, in a few words. Admin side only: staff never see
 * the word tags, or any sign that other documents exist. */
export function audienceLabel(tags: readonly string[]): string {
  return tags.length === 0 ? 'For everyone' : `For ${tags.join(', ')}`
}

/** "a", "a or b", "a, b or c": a member needs only one of the tags. */
function anyOf(tags: readonly string[]): string {
  if (tags.length <= 1) return tags[0] ?? ''
  return `${tags.slice(0, -1).join(', ')} or ${tags[tags.length - 1]}`
}

/** How long ago a document last changed, as a duration, so it needs no
 * timezone and cannot name the wrong day. */
export function updatedLabel(iso: string, nowMs: number): string {
  const then = Date.parse(iso)
  if (!Number.isFinite(then)) return 'Updated'
  const seconds = Math.max(0, Math.floor((nowMs - then) / 1000))
  const ago = (n: number, unit: string) =>
    `Updated ${n} ${unit}${n === 1 ? '' : 's'} ago`
  if (seconds < 60) return 'Updated just now'
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return ago(minutes, 'minute')
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return ago(hours, 'hour')
  const days = Math.floor(hours / 24)
  if (days < 30) return ago(days, 'day')
  if (days < 365) return ago(Math.floor(days / 30), 'month')
  return 'Updated over a year ago'
}

export const ARTICLE_STATUS_LABEL: Record<ArticleStatus, string> = {
  draft: 'Draft',
  published: 'Published',
}

/** Draft is waiting (ring), published is live (circle). */
export const ARTICLE_STATUS_TONE: Record<ArticleStatus, StatusTone> = {
  draft: 'pending',
  published: 'up',
}

/** A title short enough to sit inside a sentence. */
export function clipTitle(title: string, max = 72): string {
  const t = title.trim()
  return t.length <= max ? t : `${t.slice(0, max - 1).trimEnd()}…`
}

/** The top of the edit screen: the document's state is the answer. */
export function editHeadline(input: {
  status: ArticleStatus
  title: string
}): LibraryHeadline {
  const name = `“${clipTitle(input.title)}”`
  if (input.status === 'published') {
    return {
      title: 'This one is published',
      accent: 'published',
      subtitle: `Staff can read ${name} now. What you save here is what they see.`,
    }
  }
  return {
    title: 'This one is a draft',
    accent: 'draft',
    subtitle: `Only admins can see ${name}. Publish it when it is ready.`,
  }
}

/** Who reads the document, now or once it is published. */
export function readersSentence(
  status: ArticleStatus,
  tags: readonly string[],
): string {
  if (status === 'published') {
    return tags.length === 0
      ? 'Everyone in your organization can read it.'
      : `People tagged ${anyOf(tags)} can read it.`
  }
  return tags.length === 0
    ? 'Publishing shows it to everyone in your organization.'
    : `Publishing shows it to people tagged ${anyOf(tags)}.`
}

/** What an admin should know before deleting, by the document's state. */
export function deleteAdvice(status: ArticleStatus): string {
  return status === 'published'
    ? 'Staff can read this document today. To hide it and keep the words, unpublish it instead.'
    : 'This is a draft, so only admins can see it. Deleting removes the words too.'
}

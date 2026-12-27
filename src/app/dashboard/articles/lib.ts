import type { StatusTone } from '@/components/status-mark'
import type { Article, ArticleStatus } from '@/lib/db/types'

/**
 * The Documents screens an admin manages, as pure logic: what the sentence
 * under the page name may claim, how the documents sort into folders, how a
 * row describes its document, and what the publish and delete steps say.
 * No data access here; the pages fetch and this decides.
 *
 * Staff read the same documents on their own list. It is built from the
 * same folders, and its wording lives beside its pages.
 */

export type LibraryHeadline = {
  title: string
  /** The words the headline turns on, always a piece of the title, or null. */
  accent: string | null
  subtitle: string
}

/**
 * The sentence under the page name. It says what the documents are for and
 * counts the drafts, because a draft is the one thing here that is waiting
 * on the admin. The counts are of every document, so the sentence does not
 * change while a search is on.
 *
 * It claims only what holds for every organization. Staff read what is
 * published, never a draft, and the assistant answers from the published
 * documents only (the chat's own retrieval filters to them). An organization
 * may have no assistant at all, and this screen does not know, so the
 * sentence says "when it is set up" instead of promising answers.
 */
export function librarySentence(input: { total: number; drafts: number }): string {
  const total = Math.max(0, input.total)
  const drafts = Math.min(Math.max(0, input.drafts), total)
  if (total === 0) return 'No documents yet.'
  if (drafts === total) {
    return total === 1
      ? 'Your one document is a draft, so staff cannot read it yet.'
      : `All ${total} documents are drafts, so staff cannot read anything yet.`
  }
  if (drafts === 0) {
    return total === 1
      ? 'Staff can read this document, and the assistant answers from it when it is set up. It is published.'
      : `Staff can read these, and the assistant answers from them when it is set up. All ${total} are published.`
  }
  return `Staff can read the published ones, and the assistant answers from them when it is set up. ${drafts} of ${total} ${
    drafts === 1 ? 'is a draft' : 'are drafts'
  }.`
}

/**
 * What a search or a single folder has narrowed the list to, said beside the
 * search box. Null when nothing narrows it.
 */
export function filterSentence(input: {
  category: string
  q: string
  shown: number
}): string | null {
  const category = input.category.trim()
  const q = input.q.trim()
  const shown = Math.max(0, input.shown)
  if (!category && !q) return null
  if (shown === 0) return 'No document matches.'
  if (!q) return `Showing only ${category}.`
  const where = category ? ` in ${category}` : ''
  return shown === 1
    ? `One title${where} has “${q}” in it.`
    : `${shown} titles${where} have “${q}” in them.`
}

/**
 * Who a document is for, in a few words. Admin side only: staff never see
 * the word tags, or any sign that other documents exist.
 *
 * A tag is free text an admin typed ("it", "onsite", "frontdesk"), and there
 * is no stored name to show in its place. So the tags are set after a colon
 * as the labels they are. Run into a sentence, "For it" reads as a typo.
 */
export function audienceLabel(tags: readonly string[]): string {
  return tags.length === 0 ? 'For everyone' : `Only for: ${tags.join(', ')}`
}

/** "a", "a or b", "a, b or c": a member needs only one of the tags. */
function anyOf(tags: readonly string[]): string {
  if (tags.length <= 1) return tags[0] ?? ''
  return `${tags.slice(0, -1).join(', ')} or ${tags[tags.length - 1]}`
}

/** How long ago a moment was, as a duration, so it needs no timezone and
 * cannot name the wrong day. Null for a date that cannot be read. */
export function agoLabel(iso: string, nowMs: number): string | null {
  const then = Date.parse(iso)
  if (!Number.isFinite(then)) return null
  const seconds = Math.max(0, Math.floor((nowMs - then) / 1000))
  const ago = (n: number, unit: string) => `${n} ${unit}${n === 1 ? '' : 's'} ago`
  if (seconds < 60) return 'just now'
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return ago(minutes, 'minute')
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return ago(hours, 'hour')
  const days = Math.floor(hours / 24)
  if (days < 30) return ago(days, 'day')
  if (days < 365) return ago(Math.floor(days / 30), 'month')
  return 'over a year ago'
}

/** How long ago a document last changed. */
export function updatedLabel(iso: string, nowMs: number): string {
  const ago = agoLabel(iso, nowMs)
  return ago ? `Updated ${ago}` : 'Updated'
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

// ---------------------------------------------------------------------------
// The file organizer. A folder is a category, the one grouping the data has:
// there is no folder table, and a document with no category sits in General.

/** With this many documents or fewer on the screen, every folder starts open. */
export const OPEN_FOLDERS_UNTIL = 12

export type FolderRow = {
  id: string
  title: string
  /** Where the title leads: the edit screen for an admin, the reader for staff. */
  href: string
  updated: string
  updatedIso: string
  /** Admin list only. Staff are never shown a state or who else may read. */
  status: ArticleStatus | null
  audience: string | null
}

export type Folder = {
  name: string
  /** "3 documents", and for an admin ", 1 draft" after it. */
  count: string
  /** When the newest change in the folder was made. */
  updated: string
  updatedIso: string
  open: boolean
  rows: FolderRow[]
}

const ADMIN_LIST = '/dashboard/articles'
const READING_LIST = '/dashboard/help/articles'

/**
 * One group per name. The data layer keeps a document with no category
 * apart from one whose category is spelled the same as the label it gives
 * the uncategorized ("General"), and hands back two groups under one name.
 * On the screen that is one folder: a person cannot tell two folders called
 * General apart, and a list may not hold two items under the same key. The
 * merged group sits where the last of its parts sat, which keeps General at
 * the end, and its documents go back in title order.
 */
function oneGroupPerName(
  groups: ReadonlyArray<{ category: string; articles: readonly Article[] }>,
): Array<{ category: string; articles: readonly Article[] }> {
  const byName = new Map<string, Article[]>()
  for (const group of groups) {
    const earlier = byName.get(group.category)
    if (earlier === undefined) {
      byName.set(group.category, [...group.articles])
    } else {
      // Deleted and set again, so the name takes its latest place.
      byName.delete(group.category)
      byName.set(
        group.category,
        [...earlier, ...group.articles].sort((a, b) => a.title.localeCompare(b.title)),
      )
    }
  }
  return [...byName].map(([category, articles]) => ({ category, articles }))
}

/**
 * Folders from documents already grouped by category (groupArticlesByCategory
 * in the data layer does the grouping and the order). Two groups under one
 * name become one folder.
 *
 * A folder starts open when a search or a single category is in force, when
 * the screen holds OPEN_FOLDERS_UNTIL documents or fewer, or, for an admin,
 * when it holds a draft: a draft is waiting on the admin, so it is never
 * behind a closed folder. Otherwise it starts closed and the screen opens as
 * a short list of folders.
 */
export function buildFolders(
  groups: ReadonlyArray<{ category: string; articles: readonly Article[] }>,
  options: {
    nowMs: number
    /** A search or a category filter is narrowing the list. */
    narrowed: boolean
    /** The admin list: rows lead to the edit screen and carry a state. */
    manage: boolean
  },
): Folder[] {
  const onScreen = groups.reduce((n, g) => n + g.articles.length, 0)
  return oneGroupPerName(groups)
    .filter((group) => group.articles.length > 0)
    .map((group) => {
      const drafts = group.articles.filter((a) => a.status === 'draft').length
      const newest = group.articles.reduce((latest, a) =>
        Date.parse(a.updated_at) > Date.parse(latest.updated_at) ? a : latest,
      )
      const n = group.articles.length
      const documents = n === 1 ? '1 document' : `${n} documents`
      return {
        name: group.category,
        count:
          options.manage && drafts > 0
            ? `${documents}, ${drafts === 1 ? '1 draft' : `${drafts} drafts`}`
            : documents,
        updated: updatedLabel(newest.updated_at, options.nowMs),
        updatedIso: newest.updated_at,
        open:
          options.narrowed ||
          onScreen <= OPEN_FOLDERS_UNTIL ||
          (options.manage && drafts > 0),
        rows: group.articles.map((a) => ({
          id: a.id,
          title: a.title,
          href: options.manage
            ? `${ADMIN_LIST}/${a.id}/edit`
            : `${READING_LIST}/${a.id}`,
          updated: updatedLabel(a.updated_at, options.nowMs),
          updatedIso: a.updated_at,
          status: options.manage ? (a.status as ArticleStatus) : null,
          audience: options.manage ? audienceLabel(a.audience_tags) : null,
        })),
      }
    })
}

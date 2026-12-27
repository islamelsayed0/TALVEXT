/**
 * The staff reading list, as pure logic. Staff call these "Documents", the
 * word on their menu, and that is always the name of the page. Nothing here
 * may hint that other documents exist: the database already decided what
 * this person can read, and every count is of that and nothing else.
 */

/** The sentence under the page name. */
export function documentsSentence(input: { count: number; q: string }): string {
  const count = Math.max(0, input.count)
  if (count === 0 && !input.q.trim()) {
    return 'No documents yet. When your IT team publishes guides for you, they show up here.'
  }
  return 'Guides from your IT team.'
}

/** What a search found, said beside the search box. Null with no search on. */
export function searchSentence(input: { count: number; q: string }): string | null {
  const q = input.q.trim()
  const count = Math.max(0, input.count)
  if (!q) return null
  if (count === 0) {
    return `No document has “${q}” in its title. Try other words.`
  }
  return count === 1
    ? `One title has “${q}” in it.`
    : `${count} titles have “${q}” in them.`
}

/**
 * Only the published documents, in the order given.
 *
 * The database decides which rows a session receives, and for a member that
 * is already published documents they are allowed to read. An admin is sent
 * their organization's drafts as well, because an admin may read them, so
 * the pages staff read put every list through this first: the reading list,
 * and the count that decides whether its door is drawn, show an admin what a
 * member would get and never a draft.
 *
 * This is not the boundary between organizations or audiences. Row level
 * security is, and tests/isolation proves it against a real database.
 */
export function publishedOnly<T extends { status: string }>(
  articles: readonly T[],
): T[] {
  return articles.filter((a) => a.status === 'published')
}

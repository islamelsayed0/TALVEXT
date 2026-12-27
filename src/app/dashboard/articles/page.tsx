import { requireAdmin } from '@/lib/auth/org-viewer'
import { groupArticlesByCategory, listArticles } from '@/lib/db/articles'

import { buildFolders, filterSentence, librarySentence } from './lib'
import { LibraryScreen } from './ui'

// The menu and the page call this Documents. The tab says Manage documents,
// because staff read the same documents on a page titled Documents and no
// two pages may share a title.
export const metadata = { title: 'Manage documents — Talvext' }

/**
 * Documents, as an admin manages them (F14): a file organizer, one folder
 * per category. RLS gives an admin every article in the org including
 * drafts; the category filter and title search narrow at the database.
 * Members never reach this screen (requireAdmin, and the nav never offers
 * it); they read at /dashboard/help/articles.
 */
export default async function ArticlesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  await requireAdmin()

  const sp = await searchParams
  const asString = (v: string | string[] | undefined) =>
    typeof v === 'string' ? v : ''
  const category = asString(sp.category)
  const q = asString(sp.q)

  // Two reads: the narrowed rows to show, and the whole set for the counts
  // in the sentence, so it never changes meaning while a search is on.
  const [articles, all] = await Promise.all([
    listArticles({ category: category || undefined, q: q || undefined }),
    listArticles(),
  ])
  const drafts = all.filter((a) => a.status === 'draft').length
  const nowMs = new Date().getTime()

  return (
    <LibraryScreen
      sentence={librarySentence({ total: all.length, drafts })}
      folders={buildFolders(groupArticlesByCategory(articles), {
        nowMs,
        narrowed: category !== '' || q !== '',
        manage: true,
      })}
      total={all.length}
      category={category}
      q={q}
      narrowed={filterSentence({ category, q, shown: articles.length })}
    />
  )
}

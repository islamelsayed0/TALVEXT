import { requireAdmin } from '@/lib/auth/org-viewer'
import {
  collectCategories,
  listArticles,
} from '@/lib/db/articles'

import { libraryHeadline, listTitle } from './lib'
import { LibraryScreen } from './ui'

// The menu calls this Library; staff read the same documents under Documents.
export const metadata = { title: 'Library — Talvext' }

/**
 * The Library: admin article management (F14). RLS gives an admin every
 * article in the org including drafts; the category filter and title search
 * narrow at the database. Members never reach this screen (requireAdmin, and
 * the nav never offers it); their reading surface is Documents.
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

  // Two reads: the filtered rows to show, and the unfiltered set for the
  // category options so the filter bar never loses entries while filtered.
  const [articles, all] = await Promise.all([
    listArticles({ category: category || undefined, q: q || undefined }),
    listArticles(),
  ])
  const categories = collectCategories(all)
  const drafts = all.filter((a) => a.status === 'draft').length
  const nowMs = new Date().getTime()

  return (
    <LibraryScreen
      headline={libraryHeadline({ total: all.length, drafts })}
      title={listTitle({ category, q })}
      articles={articles}
      total={all.length}
      categories={categories}
      category={category}
      q={q}
      nowMs={nowMs}
    />
  )
}

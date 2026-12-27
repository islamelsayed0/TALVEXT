import { groupArticlesByCategory, listArticles } from '@/lib/db/articles'

import { buildFolders } from '../../articles/lib'
import { documentsSentence, searchSentence } from './lib'
import { DocumentsScreen } from './ui'

export const metadata = { title: 'Documents — Talvext' }

/**
 * The member reading list (F14), a door off the staff home. RLS is the entire
 * visibility rule: this session receives published articles whose audience
 * admits them and nothing else, so there is no locked state, no count of
 * hidden rows, nothing here to indicate other articles exist. A file
 * organizer, one folder per category, with a simple title search. Member
 * facing copy: no jargon, and the word tags never appears on this side.
 */
export default async function HelpArticlesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const sp = await searchParams
  const q = typeof sp.q === 'string' ? sp.q : ''

  // Admins reading through this door see their whole org via their own RLS,
  // drafts included; keep the reading surface to what members get.
  const articles = (await listArticles({ q: q || undefined })).filter(
    (a) => a.status === 'published',
  )
  const nowMs = new Date().getTime()

  return (
    <DocumentsScreen
      sentence={documentsSentence({ count: articles.length, q })}
      folders={buildFolders(groupArticlesByCategory(articles), {
        nowMs,
        narrowed: q !== '',
        manage: false,
      })}
      q={q}
      found={searchSentence({ count: articles.length, q })}
    />
  )
}

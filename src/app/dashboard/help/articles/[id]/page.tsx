import { notFound } from 'next/navigation'

import { parseMarkdown } from '@/lib/articles/markdown'
import { getArticle } from '@/lib/db/articles'

import { DocumentScreen } from '../ui'

export const metadata = { title: 'Documents — Talvext' }

/**
 * One article, rendered from markdown to React elements server side (never
 * raw HTML). RLS already decided this session may read it; an article
 * outside the caller's audience, a draft, or another org's row all resolve
 * to null here and 404 identically, indistinguishable from never existing.
 */
export default async function HelpArticlePage({
  params,
}: {
  params: Promise<{ id: string }>
}) {
  const { id } = await params
  const article = await getArticle(id)
  if (!article || article.status !== 'published') notFound()

  const blocks = parseMarkdown(article.body)

  return (
    <DocumentScreen
      title={article.title}
      category={article.category}
      blocks={blocks}
    />
  )
}

import { notFound } from 'next/navigation'

import { requireAdmin } from '@/lib/auth/org-viewer'
import { getArticle } from '@/lib/db/articles'

import type { ArticleStatus } from '@/lib/db/types'

import { deleteArticleAction } from '../../actions'
import { DeleteArticleScreen } from '../../ui'

export const metadata = { title: 'Delete document — Talvext' }

/**
 * The plain confirmation for deletion, the monitors idiom: its own page,
 * fully server side. The delete button uses the primary accent, not red;
 * red is reserved for status meaning, never chrome.
 */
export default async function DeleteArticlePage({
  params,
}: {
  params: Promise<{ id: string }>
}) {
  await requireAdmin()

  const { id } = await params
  const article = await getArticle(id)
  if (!article) notFound()

  return (
    <DeleteArticleScreen
      article={{
        id: article.id,
        title: article.title,
        status: article.status as ArticleStatus,
      }}
      action={deleteArticleAction}
    />
  )
}

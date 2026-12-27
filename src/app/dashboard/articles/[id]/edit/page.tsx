import { notFound } from 'next/navigation'

import { requireAdmin } from '@/lib/auth/org-viewer'
import {
  collectAudienceTags,
  collectCategories,
  getArticle,
  listArticles,
} from '@/lib/db/articles'

import type { ArticleStatus } from '@/lib/db/types'

import { setArticleStatusAction, updateArticleAction } from '../../actions'
import { editHeadline } from '../../lib'
import { EditArticleScreen, articleFormDefaults } from '../../ui'

export const metadata = { title: 'Edit document — Talvext' }

/**
 * Edit, publish, unpublish, or head to deletion. Publish state is its own
 * form, separate from the field edits, so one press does one thing and the
 * audit log records exactly one action either way.
 */
export default async function EditArticlePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  await requireAdmin()

  const { id } = await params
  const sp = await searchParams
  const asString = (v: string | string[] | undefined) =>
    typeof v === 'string' ? v : ''

  const [article, all] = await Promise.all([getArticle(id), listArticles()])
  if (!article) notFound()

  const status = article.status as ArticleStatus
  const hasRoundTrip = asString(sp.error) !== ''
  const defaults = hasRoundTrip
    ? {
        title: asString(sp.title),
        category: asString(sp.category),
        audienceTags: asString(sp.audience),
        body: asString(sp.body),
      }
    : articleFormDefaults(article)

  return (
    <EditArticleScreen
      headline={editHeadline({ status, title: article.title })}
      article={{ id: article.id, audience_tags: article.audience_tags, status }}
      updateAction={updateArticleAction}
      statusAction={setArticleStatusAction}
      error={asString(sp.error) || undefined}
      defaults={defaults}
      categorySuggestions={collectCategories(all)}
      tagSuggestions={collectAudienceTags(all)}
    />
  )
}

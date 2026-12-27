import Link from 'next/link'

import { StatusText } from '@/components/status-mark'
import type { Article, ArticleStatus } from '@/lib/db/types'

import {
  ALERT,
  BODY,
  choicePill,
  Doors,
  FIELD,
  FIELD_AREA,
  GlassPage,
  Hero,
  LabelledField,
  LINE_EDGE,
  PANE,
  PANE_TITLE,
  PILL_GO,
  PILL_QUIET,
  QUIET,
  QUIET_TITLE,
  ROW_LINK,
  STATUS,
} from '../_shell/glass'
import {
  ARTICLE_STATUS_LABEL,
  ARTICLE_STATUS_TONE,
  audienceLabel,
  categoryLabel,
  deleteAdvice,
  readersSentence,
  updatedLabel,
  type LibraryHeadline,
} from './lib'

/**
 * The Library screens, in the glass look: the list an admin manages, the
 * form a document is written in, and the confirm page for deleting one.
 *
 * All server rendered. Every form posts to a server action, and a refused
 * save comes back through the query string with the words kept (the monitors
 * form idiom). A document's state is always a shape and a word through
 * StatusText, never a color alone.
 */

const LIBRARY = '/dashboard/articles'
const NEW = '/dashboard/articles/new'
const READING_LIST = '/dashboard/help/articles'

export function ArticleStatusMark({ status }: { status: ArticleStatus }) {
  return (
    <StatusText
      tone={ARTICLE_STATUS_TONE[status]}
      label={ARTICLE_STATUS_LABEL[status]}
      size={11}
      className={STATUS}
    />
  )
}

function libraryHref(category: string, q: string): string {
  const params = new URLSearchParams()
  if (category) params.set('category', category)
  if (q) params.set('q', q)
  const s = params.toString()
  return s ? `${LIBRARY}?${s}` : LIBRARY
}

/** One document in the list: its name, where it sits and who it is for, and
 * its state. The name is the link, underlined. */
function ArticleRow({ article, nowMs }: { article: Article; nowMs: number }) {
  return (
    <li
      className={`${LINE_EDGE} grid grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)_128px] items-center gap-x-6 gap-y-2 max-sm:grid-cols-1`}
    >
      <span className="flex min-w-0 flex-col gap-1">
        <strong className="text-[17px] font-medium text-pretty text-foreground">
          <Link href={`${LIBRARY}/${article.id}/edit`} className={ROW_LINK}>
            {article.title}
          </Link>
        </strong>
        <span className={QUIET}>{updatedLabel(article.updated_at, nowMs)}</span>
      </span>
      <span className="flex min-w-0 flex-col gap-1">
        <span className="text-[15.5px] text-secondary-foreground">
          {categoryLabel(article.category)}
        </span>
        <span className={QUIET}>{audienceLabel(article.audience_tags)}</span>
      </span>
      <span className="sm:justify-self-end">
        <ArticleStatusMark status={article.status as ArticleStatus} />
      </span>
    </li>
  )
}

export function LibraryScreen({
  headline,
  title,
  articles,
  total,
  categories,
  category,
  q,
  nowMs,
}: {
  headline: LibraryHeadline
  /** The heading over the list: what the rows under it are. */
  title: string
  /** The rows to show, already narrowed by the filter. */
  articles: Article[]
  /** How many documents exist with no filter on. */
  total: number
  categories: string[]
  category: string
  q: string
  nowMs: number
}) {
  const filtered = category !== '' || q !== ''
  return (
    <GlassPage width="max-w-[960px]">
      <Hero {...headline} />

      {total === 0 ? (
        <section
          aria-labelledby="library-start"
          className={`${PANE} flex flex-col items-start gap-3.5`}
        >
          <h2 id="library-start" className={PANE_TITLE}>
            Write the first one
          </h2>
          <p className={`${BODY} max-w-[38rem] text-pretty`}>
            Pick the question you answer most often. A document starts as a
            draft, and you choose who can read it before you publish.
          </p>
          <div className="pt-3">
            <Link href={NEW} className={PILL_GO}>
              Write a document
            </Link>
          </div>
        </section>
      ) : (
        <div className="flex flex-col gap-[18px]">
          <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
            {categories.length > 0 ? (
              <nav
                aria-label="Filter by category"
                className="flex flex-wrap items-center gap-2"
              >
                <Link
                  href={libraryHref('', q)}
                  aria-current={category === '' ? 'page' : undefined}
                  className={choicePill(category === '')}
                >
                  All
                </Link>
                {categories.map((c) => (
                  <Link
                    key={c}
                    href={libraryHref(c, q)}
                    aria-current={category === c ? 'page' : undefined}
                    className={choicePill(category === c)}
                  >
                    {c}
                  </Link>
                ))}
              </nav>
            ) : null}
            <form
              role="search"
              action={LIBRARY}
              className="ml-auto flex items-center gap-2 max-sm:w-full"
            >
              {category ? (
                <input type="hidden" name="category" value={category} />
              ) : null}
              <label htmlFor="library-q" className="sr-only">
                Search titles
              </label>
              <input
                id="library-q"
                type="search"
                name="q"
                defaultValue={q}
                placeholder="Search titles"
                className={`${FIELD} h-11 w-[240px] max-sm:w-auto max-sm:min-w-0 max-sm:flex-1`}
              />
              <button type="submit" className={PILL_QUIET}>
                Search
              </button>
            </form>
          </div>

          <section aria-labelledby="library-list" className={PANE}>
            <div className="mb-5 flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
              <h2 id="library-list" className={QUIET_TITLE}>
                {title}
              </h2>
              <Link href={NEW} className={PILL_GO}>
                New document
              </Link>
            </div>
            {articles.length === 0 ? (
              <p className={BODY}>
                No document matches.{' '}
                {filtered ? (
                  <>
                    <Link href={LIBRARY} className={`text-foreground ${ROW_LINK}`}>
                      Show every document
                    </Link>
                    .
                  </>
                ) : null}
              </p>
            ) : (
              <ul>
                {articles.map((a) => (
                  <ArticleRow key={a.id} article={a} nowMs={nowMs} />
                ))}
              </ul>
            )}
          </section>
        </div>
      )}

      <Doors
        label="More"
        doors={[{ href: READING_LIST, label: 'See what staff see' }]}
      />
    </GlassPage>
  )
}

export type ArticleFormDefaults = {
  title: string
  category: string
  audienceTags: string
  body: string
}

export function articleFormDefaults(article: Article): ArticleFormDefaults {
  return {
    title: article.title,
    category: article.category ?? '',
    audienceTags: article.audience_tags.join(', '),
    body: article.body,
  }
}

/**
 * The create and edit form. Category and audience suggest existing values
 * from current data (no category or tag table, ruling 3): category through a
 * native datalist, audience as a hint line of tags already in use. Body is a
 * plain textarea for markdown by ruling; no editor dependency.
 */
function ArticleForm({
  action,
  submitLabel,
  defaults,
  categorySuggestions,
  tagSuggestions,
  error,
  articleId,
}: {
  action: (formData: FormData) => Promise<void>
  submitLabel: string
  defaults: ArticleFormDefaults
  categorySuggestions: string[]
  tagSuggestions: string[]
  error?: string
  articleId?: string
}) {
  return (
    <section aria-labelledby="document-form" className={PANE}>
      <h2 id="document-form" className={QUIET_TITLE}>
        The document
      </h2>
      <form action={action} className="mt-5 flex flex-col gap-6">
        {articleId ? <input type="hidden" name="id" value={articleId} /> : null}
        {error ? (
          <p role="alert" className={ALERT}>
            {error}
          </p>
        ) : null}

        <LabelledField id="article-title" label="Title">
          {({ id }) => (
            <input
              id={id}
              name="title"
              defaultValue={defaults.title}
              required
              maxLength={200}
              className={FIELD}
              placeholder="How to connect the office printer"
            />
          )}
        </LabelledField>

        <div className="grid gap-6 sm:grid-cols-2">
          <LabelledField
            id="article-category"
            label="Category"
            hint="Groups documents for readers. Leave it empty for General."
          >
            {({ id, describedBy }) => (
              <>
                <input
                  id={id}
                  name="category"
                  defaultValue={defaults.category}
                  maxLength={60}
                  list="article-categories"
                  aria-describedby={describedBy}
                  className={FIELD}
                  placeholder="Printers"
                />
                <datalist id="article-categories">
                  {categorySuggestions.map((c) => (
                    <option key={c} value={c} />
                  ))}
                </datalist>
              </>
            )}
          </LabelledField>

          <LabelledField
            id="article-audience"
            label="Audience tags"
            hint={
              <>
                Separate tags with commas. Leave it empty and everyone can
                read it.
                {tagSuggestions.length > 0
                  ? ` In use: ${tagSuggestions.join(', ')}.`
                  : ''}
              </>
            }
          >
            {({ id, describedBy }) => (
              <input
                id={id}
                name="audience"
                defaultValue={defaults.audienceTags}
                aria-describedby={describedBy}
                className={FIELD}
                placeholder="onsite, printers"
              />
            )}
          </LabelledField>
        </div>

        <LabelledField
          id="article-body"
          label="Body"
          hint="Plain text with markdown. Start a line with # for a heading, or with 1. for a numbered step."
        >
          {({ id, describedBy }) => (
            <textarea
              id={id}
              name="body"
              defaultValue={defaults.body}
              required
              rows={16}
              aria-describedby={describedBy}
              className={`${FIELD_AREA} min-h-[360px] resize-y`}
              placeholder={'# Before you start\n\n1. Step one\n2. Step two'}
            />
          )}
        </LabelledField>

        <div className="flex flex-wrap gap-2.5">
          <button type="submit" className={PILL_GO}>
            {submitLabel}
          </button>
          <Link href={LIBRARY} className={PILL_QUIET}>
            Cancel
          </Link>
        </div>
      </form>
    </section>
  )
}

export function NewArticleScreen({
  action,
  defaults,
  categorySuggestions,
  tagSuggestions,
  error,
}: {
  action: (formData: FormData) => Promise<void>
  defaults: ArticleFormDefaults
  categorySuggestions: string[]
  tagSuggestions: string[]
  error?: string
}) {
  return (
    <GlassPage width="max-w-[760px]">
      <Hero
        title="Write a document"
        accent={null}
        subtitle="It starts as a draft. Only admins can see it until you publish."
      />
      <ArticleForm
        action={action}
        submitLabel="Save draft"
        defaults={defaults}
        categorySuggestions={categorySuggestions}
        tagSuggestions={tagSuggestions}
        error={error}
      />
      <Doors label="More" doors={[{ href: LIBRARY, label: 'Back to the library' }]} />
    </GlassPage>
  )
}

/**
 * Edit, publish, unpublish, or head to deletion. Publish state is its own
 * form, separate from the field edits, so one press does one thing and the
 * audit log records exactly one action either way.
 */
export function EditArticleScreen({
  headline,
  article,
  updateAction,
  statusAction,
  defaults,
  categorySuggestions,
  tagSuggestions,
  error,
}: {
  headline: LibraryHeadline
  article: Pick<Article, 'id' | 'audience_tags'> & { status: ArticleStatus }
  updateAction: (formData: FormData) => Promise<void>
  statusAction: (formData: FormData) => Promise<void>
  defaults: ArticleFormDefaults
  categorySuggestions: string[]
  tagSuggestions: string[]
  error?: string
}) {
  const draft = article.status === 'draft'
  return (
    <GlassPage width="max-w-[760px]">
      <Hero {...headline} />
      <div className="flex flex-col gap-[18px]">
        <ArticleForm
          action={updateAction}
          submitLabel="Save changes"
          defaults={defaults}
          categorySuggestions={categorySuggestions}
          tagSuggestions={tagSuggestions}
          error={error}
          articleId={article.id}
        />

        <section aria-labelledby="document-readers" className={PANE}>
          <h2 id="document-readers" className={QUIET_TITLE}>
            Who can read it
          </h2>
          <div className="mt-4 flex flex-wrap items-baseline gap-x-4 gap-y-1.5">
            <ArticleStatusMark status={article.status} />
            <p className={`${BODY} min-w-0 flex-1 basis-[18rem]`}>
              {draft ? 'Only admins, for now. ' : ''}
              {readersSentence(article.status, article.audience_tags)}
            </p>
          </div>
          <form action={statusAction} className="mt-6">
            <input type="hidden" name="id" value={article.id} />
            <input
              type="hidden"
              name="status"
              value={draft ? 'published' : 'draft'}
            />
            <button type="submit" className={draft ? PILL_GO : PILL_QUIET}>
              {draft ? 'Publish' : 'Unpublish'}
            </button>
          </form>
          <p className={`${QUIET} mt-4`}>
            {draft
              ? 'Publishing uses the last saved version. Save your changes first.'
              : 'Unpublishing turns it back into a draft and keeps the words.'}
          </p>
        </section>
      </div>

      <Doors
        label="More"
        doors={[
          { href: LIBRARY, label: 'Back to the library' },
          ...(draft
            ? []
            : [
                {
                  href: `${READING_LIST}/${article.id}`,
                  label: 'Read it as staff do',
                },
              ]),
          { href: `${LIBRARY}/${article.id}/delete`, label: 'Delete this document' },
        ]}
      />
    </GlassPage>
  )
}

/**
 * The plain confirmation for deletion, the monitors idiom: its own page,
 * fully server side. The delete button uses the primary accent, not red;
 * red is reserved for status meaning, never chrome.
 */
export function DeleteArticleScreen({
  article,
  action,
}: {
  article: Pick<Article, 'id' | 'title'> & { status: ArticleStatus }
  action: (formData: FormData) => Promise<void>
}) {
  return (
    <GlassPage width="max-w-[760px]">
      <Hero
        title="Delete this document?"
        accent={null}
        subtitle="It will be gone for every reader. There is no undo."
      />
      <section aria-labelledby="delete-what" className={PANE}>
        <h2 id="delete-what" className={`${PANE_TITLE} text-pretty`}>
          {article.title}
        </h2>
        <div className="mt-4 flex flex-wrap items-baseline gap-x-4 gap-y-1.5">
          <ArticleStatusMark status={article.status} />
          <p className={`${BODY} min-w-0 flex-1 basis-[18rem]`}>
            {deleteAdvice(article.status)}
          </p>
        </div>
        <form action={action} className="mt-7 flex flex-wrap gap-2.5">
          <input type="hidden" name="id" value={article.id} />
          <button type="submit" className={PILL_GO}>
            Delete document
          </button>
          <Link href={`${LIBRARY}/${article.id}/edit`} className={PILL_QUIET}>
            Keep it
          </Link>
        </form>
      </section>
    </GlassPage>
  )
}

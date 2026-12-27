import Link from 'next/link'

import { StatusText } from '@/components/status-mark'
import type { Article, ArticleStatus } from '@/lib/db/types'

import {
  ALERT,
  BODY,
  Doors,
  FIELD,
  FIELD_AREA,
  GlassPage,
  Hero,
  LabelledField,
  PANE,
  PANE_TITLE,
  PILL_GO,
  PILL_QUIET,
  QUIET,
  QUIET_TITLE,
  STATUS,
} from '../_shell/glass'
import {
  FOOTNOTE,
  MORE,
  PILL,
  PILL_PLAIN,
  ScreenHead,
  ScreenPage,
  TablePanel,
} from '../_shell/table'
import {
  ARTICLE_STATUS_LABEL,
  ARTICLE_STATUS_TONE,
  deleteAdvice,
  readersSentence,
  type Folder,
  type LibraryHeadline,
} from './lib'

/**
 * The Documents screens an admin works in: the list, built as a file
 * organizer on the plain screen kit, and (still in the older glass look) the
 * form a document is written in and the confirm page for deleting one.
 *
 * The organizer and the search box are shared with the list staff read, so
 * the two cannot drift apart.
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

// ---------------------------------------------------------------------------
// Shared pieces. Not in the kit (../_shell/table.tsx) yet; they are written
// from its values so they can move there unchanged.

// The field and the hidden copy of its placeholder must agree on everything
// that decides a width: the type size, the side padding and the border.
const SEARCH_TYPE = 'text-[16px] lg:text-[14px]'
const SEARCH_BOX = 'border px-4'

/**
 * A search box and its button. The form is a plain GET, so the search lives
 * in the address and works with no script.
 *
 * The field can never be narrower than its placeholder. A hidden copy of the
 * placeholder, set in the same type with the same padding, shares the
 * field's grid cell and holds it open; when a narrow screen cannot fit both
 * that and the button on one line, the button wraps under the field instead
 * of the words being cut. 16px type below the wide layout, so a phone does
 * not zoom in on focus.
 */
export function SearchForm({
  action,
  id,
  label,
  placeholder,
  q,
  keep,
  className = '',
}: {
  /** The page the search is sent to. */
  action: string
  id: string
  /** The field's name for assistive technology. */
  label: string
  placeholder: string
  q: string
  /** Other choices in force, carried along as hidden fields. */
  keep?: ReadonlyArray<{ name: string; value: string }>
  className?: string
}) {
  return (
    <form
      role="search"
      action={action}
      className={`flex max-w-full flex-wrap items-center gap-2 ${className}`}
    >
      {keep?.map((field) => (
        <input key={field.name} type="hidden" name={field.name} value={field.value} />
      ))}
      <label htmlFor={id} className="sr-only">
        {label}
      </label>
      <span className="grid min-w-min flex-1 sm:w-[264px] sm:flex-none">
        <span
          aria-hidden
          className={`invisible col-start-1 row-start-1 border-transparent whitespace-nowrap ${SEARCH_BOX} ${SEARCH_TYPE}`}
        >
          {placeholder}
        </span>
        <input
          id={id}
          // A plain text field, not type="search": a browser reserves room
          // inside a search field for its own clear button even while the
          // field is empty, and that room is what cut the placeholder short.
          // The form's role and the key on a phone's keyboard still say search.
          type="text"
          enterKeyHint="search"
          name="q"
          // The browser's own default width for a field would hold the cell
          // wider than the placeholder needs.
          size={1}
          defaultValue={q}
          placeholder={placeholder}
          className={`col-start-1 row-start-1 h-10 w-full min-w-0 rounded-full border-white/36 bg-white/6 text-field-text shadow-[inset_0_1px_0_rgba(255,255,255,0.08)] transition-colors placeholder:text-muted-foreground focus:border-(--ring) max-lg:h-11 pointer-coarse:h-11 ${SEARCH_BOX} ${SEARCH_TYPE}`}
        />
      </span>
      <button type="submit" className={PILL_PLAIN}>
        Search
      </button>
    </form>
  )
}

function Chevron() {
  return (
    <svg
      width="12"
      height="12"
      viewBox="0 0 12 12"
      aria-hidden
      className="flex-none text-muted-foreground transition-transform duration-150 group-open:rotate-90"
    >
      <path
        d="M4.5 2.5 8 6 4.5 9.5"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}

function FolderIcon() {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 16 16"
      aria-hidden
      className="flex-none text-secondary-foreground"
    >
      <path
        d="M1.75 4.5c0-.83.67-1.5 1.5-1.5h2.9c.4 0 .78.16 1.06.44l.85.85c.1.1.22.15.36.15h4.33c.83 0 1.5.67 1.5 1.5v5.56c0 .83-.67 1.5-1.5 1.5H3.25c-.83 0-1.5-.67-1.5-1.5v-7Z"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinejoin="round"
      />
    </svg>
  )
}

/**
 * The file organizer: one row per folder, each opening in place to show its
 * documents. A folder is a native details element, so it opens and closes
 * with no script and with the keyboard, and says whether it is open to
 * assistive technology on its own; the chevron only repeats that for the eye.
 *
 * `manage` adds what only an admin sees on a row: who the document is for,
 * and whether it is published.
 */
export function FolderList({
  label,
  folders,
  manage,
}: {
  /** What the list is, for a screen reader. */
  label: string
  folders: readonly Folder[]
  manage: boolean
}) {
  // The last column of a folder and of its documents is the same 164px, so
  // "Updated" lines up down the right side of the panel.
  const rowColumns = manage
    ? 'lg:grid-cols-[minmax(0,1fr)_minmax(0,200px)_108px_164px]'
    : 'lg:grid-cols-[minmax(0,1fr)_164px]'
  return (
    <TablePanel>
      <ul aria-label={label} className="text-[14px]">
        {folders.map((folder) => (
          <li key={folder.name} className="border-b border-white/8 last:border-b-0">
            <details open={folder.open} className="group">
              <summary className="block cursor-pointer list-none px-[18px] py-3 -outline-offset-3 transition-colors duration-150 hover:bg-white/5 max-[359px]:px-3 [&::-webkit-details-marker]:hidden">
                <span className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-2.5 gap-y-0.5 lg:grid-cols-[auto_minmax(0,1fr)_164px]">
                  <span className="flex items-center gap-2">
                    <Chevron />
                    <FolderIcon />
                  </span>
                  <span className="flex min-w-0 flex-wrap items-baseline gap-x-3">
                    <span className="font-semibold text-foreground">{folder.name}</span>
                    <span className="text-[13px] text-muted-foreground">
                      {folder.count}
                    </span>
                  </span>
                  <time
                    dateTime={folder.updatedIso}
                    className="col-start-2 text-[13px] text-muted-foreground lg:col-start-3"
                  >
                    {folder.updated}
                  </time>
                </span>
              </summary>
              <ul aria-label={`Documents in ${folder.name}`} className="pb-1.5">
                {folder.rows.map((row) => (
                  <li
                    key={row.id}
                    className="pr-[18px] pl-[38px] max-[359px]:pr-3 max-[359px]:pl-8"
                  >
                    <div
                      className={`grid items-center gap-x-4 gap-y-0.5 border-t border-white/8 py-2.5 pointer-coarse:py-3 ${rowColumns}`}
                    >
                      <span className="min-w-0">
                        <Link
                          href={row.href}
                          className="font-medium text-pretty text-foreground underline decoration-transparent underline-offset-[3px] transition-colors duration-150 hover:decoration-current max-lg:-my-3 max-lg:inline-block max-lg:py-3 max-lg:leading-5 pointer-coarse:-my-3 pointer-coarse:inline-block pointer-coarse:py-3 pointer-coarse:leading-5"
                        >
                          {row.title}
                        </Link>
                      </span>
                      <span className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-0.5 text-[13px] lg:contents">
                        {row.audience ? (
                          <span className="min-w-0 text-secondary-foreground">
                            {row.audience}
                          </span>
                        ) : null}
                        {row.status ? (
                          <span>
                            <StatusText
                              tone={ARTICLE_STATUS_TONE[row.status]}
                              label={ARTICLE_STATUS_LABEL[row.status]}
                              size={10}
                              className="text-[13px] font-semibold"
                            />
                          </span>
                        ) : null}
                        <time dateTime={row.updatedIso} className="text-muted-foreground">
                          {row.updated}
                        </time>
                      </span>
                    </div>
                  </li>
                ))}
              </ul>
            </details>
          </li>
        ))}
      </ul>
    </TablePanel>
  )
}

/** The line beside a search box that says what it found, with the way back. */
export function NarrowedLine({
  sentence,
  href,
  all,
}: {
  sentence: string
  /** The list with nothing narrowing it. */
  href: string
  all: string
}) {
  return (
    <p className="text-[13px] text-pretty text-muted-foreground">
      {sentence}{' '}
      <Link href={href} className={MORE}>
        {all}
      </Link>
    </p>
  )
}

// ---------------------------------------------------------------------------

export function LibraryScreen({
  sentence,
  folders,
  total,
  category,
  q,
  narrowed,
}: {
  /** The line under the page name: what the documents are for, and drafts. */
  sentence: string
  /** The documents to show, already narrowed and sorted into folders. */
  folders: readonly Folder[]
  /** How many documents exist with nothing narrowing the list. */
  total: number
  category: string
  q: string
  /** What the search or the category found, or null with neither on. */
  narrowed: string | null
}) {
  return (
    <ScreenPage>
      <ScreenHead title="Documents" sentence={sentence}>
        {total === 0 ? null : (
          <Link href={NEW} className={PILL}>
            New document
          </Link>
        )}
      </ScreenHead>

      {total === 0 ? (
        <TablePanel className="mt-5">
          <div className="flex flex-col items-start gap-4 px-[18px] py-6 max-[359px]:px-3">
            <p className="max-w-[38rem] text-[14px] text-pretty text-secondary-foreground">
              Write a guide here. Once you publish it, your staff can read it
              under Documents, and the assistant answers from it when it is
              set up. Pick the question you answer most often. A document
              starts as a draft, and you choose who can read it before you
              publish.
            </p>
            <Link href={NEW} className={PILL}>
              Write a document
            </Link>
          </div>
        </TablePanel>
      ) : (
        <>
          <div className="mt-5 flex flex-wrap items-center gap-x-4 gap-y-3">
            <SearchForm
              action={LIBRARY}
              id="library-q"
              label="Search titles"
              placeholder="Search titles"
              q={q}
              keep={category ? [{ name: 'category', value: category }] : undefined}
              className="max-sm:w-full"
            />
            {narrowed ? (
              <NarrowedLine sentence={narrowed} href={LIBRARY} all="Show every document" />
            ) : null}
          </div>

          {folders.length === 0 ? null : (
            <FolderList label="Folders" folders={folders} manage />
          )}
        </>
      )}

      {/* The way to the list staff read sits here, not beside the primary
          action: two pills do not fit one line of a phone. */}
      <p className={FOOTNOTE}>
        {total === 0
          ? null
          : 'A draft is not used in answers until you publish it. Only admins can see it until then. '}
        <Link href={READING_LIST} className={MORE}>
          See what staff see
        </Link>
        .
      </p>
    </ScreenPage>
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

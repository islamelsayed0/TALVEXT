import Link from 'next/link'

import type { MarkdownBlock } from '@/lib/articles/markdown'
import type { Article } from '@/lib/db/types'

import {
  BODY,
  Doors,
  FIELD,
  GlassPage,
  Hero,
  LINE_EDGE,
  LinesPane,
  PANE,
  PILL_GO,
  PILL_QUIET,
  QUIET,
  QUIET_TITLE,
  ROW_LINK,
} from '../../_shell/glass'
import type { DocumentsHeadline } from './lib'
import { MarkdownView } from './markdown-view'

/**
 * What staff read, in the glass look: the list of documents their IT team
 * published for them, and one document.
 *
 * Member facing copy: no jargon, and the word tags never appears on this
 * side. Nothing here shows a count of, or a locked door to, anything the
 * reader may not open.
 */

const READING_LIST = '/dashboard/help/articles'
const HOME = '/dashboard/help'
const REQUEST = '/dashboard/help/ticket'

export function DocumentsScreen({
  headline,
  groups,
  q,
}: {
  headline: DocumentsHeadline
  /** Already grouped by category, and already only what this reader may see. */
  groups: ReadonlyArray<{ category: string; articles: Article[] }>
  q: string
}) {
  const empty = groups.length === 0
  return (
    <GlassPage width="max-w-[760px]">
      <Hero {...headline} />

      <div className="flex flex-col gap-[18px]">
        {empty && !q ? null : (
          <form role="search" action={READING_LIST} className="flex items-center gap-2">
            <label htmlFor="documents-q" className="sr-only">
              Search documents
            </label>
            <input
              id="documents-q"
              type="search"
              name="q"
              defaultValue={q}
              placeholder="Search documents"
              className={`${FIELD} min-w-0 flex-1`}
            />
            <button type="submit" className={`${PILL_QUIET} min-h-12`}>
              Search
            </button>
          </form>
        )}

        {groups.map((group, i) => (
          <LinesPane key={group.category} id={`documents-${i}`} title={group.category}>
            {group.articles.map((a) => (
              <li key={a.id} className={LINE_EDGE}>
                <Link
                  href={`${READING_LIST}/${a.id}`}
                  className={`text-[17px] font-medium text-pretty text-foreground ${ROW_LINK}`}
                >
                  {a.title}
                </Link>
              </li>
            ))}
          </LinesPane>
        ))}
      </div>

      <Doors
        label="More"
        doors={[
          ...(q ? [{ href: READING_LIST, label: 'Every document' }] : []),
          { href: REQUEST, label: 'Send a request' },
          { href: HOME, label: 'Back to home' },
        ]}
      />
    </GlassPage>
  )
}

/**
 * One document. The page's h1 is the document's title, set at a reading
 * size rather than the hero's: a title here can run to a full sentence. The
 * body's own headings start at h2 (the parser guarantees it), so the heading
 * order holds whatever the author wrote.
 */
export function DocumentScreen({
  title,
  category,
  blocks,
}: {
  title: string
  category: string | null
  blocks: MarkdownBlock[]
}) {
  return (
    <GlassPage width="max-w-[760px]">
      <header className="pt-[clamp(30px,6vh,64px)] pb-8">
        <p className={QUIET}>
          <Link href={READING_LIST} className={`text-foreground ${ROW_LINK}`}>
            Documents
          </Link>
          {category ? <span>, {category}</span> : null}
        </p>
        <h1 className="mt-4 max-w-[19em] font-display text-[clamp(32px,4.4vw,50px)] font-normal leading-[1.08] tracking-[-0.026em] text-balance text-foreground">
          {title}
        </h1>
      </header>

      <div className="flex flex-col gap-[18px]">
        <article className={`${PANE} sm:px-10 sm:py-10`}>
          <div className="max-w-[62ch]">
            <MarkdownView blocks={blocks} />
          </div>
        </article>

        <section
          aria-labelledby="document-more-help"
          className={`${PANE} flex flex-wrap items-center justify-between gap-x-8 gap-y-4`}
        >
          <div className="min-w-0 flex-1 basis-[16rem]">
            <h2 id="document-more-help" className={QUIET_TITLE}>
              Did not solve it?
            </h2>
            <p className={`${BODY} mt-1.5`}>Your IT team can help directly.</p>
          </div>
          <Link href={REQUEST} className={PILL_GO}>
            Send a request
          </Link>
        </section>
      </div>

      <Doors
        label="More"
        doors={[
          { href: READING_LIST, label: 'All documents' },
          { href: HOME, label: 'Back to home' },
        ]}
      />
    </GlassPage>
  )
}

import Link from 'next/link'

import type { MarkdownBlock } from '@/lib/articles/markdown'

import { BODY, Doors, GlassPage, PANE, PILL_GO, QUIET, QUIET_TITLE, ROW_LINK } from '../../_shell/glass'
import { FOOTNOTE, MORE, ScreenHead, ScreenPage } from '../../_shell/table'
import type { Folder } from '../../articles/lib'
import { FolderList, NarrowedLine, SearchForm } from '../../articles/ui'
import { MarkdownView } from './markdown-view'

/**
 * What staff read: the list of documents their IT team published for them,
 * as the same file organizer an admin manages them in, and (still in the
 * older glass look) one document.
 *
 * Member facing copy: no jargon, and the word for audience labels never
 * appears on this side. Nothing here shows a count of, or a locked door to,
 * anything the reader may not open: no state, and no word about who else a
 * document is for.
 */

const READING_LIST = '/dashboard/help/articles'
const HOME = '/dashboard/help'
const REQUEST = '/dashboard/help/ticket'

export function DocumentsScreen({
  sentence,
  folders,
  q,
  found,
}: {
  /** The line under the page name. */
  sentence: string
  /** Already sorted into folders, and already only what this reader may see. */
  folders: readonly Folder[]
  q: string
  /** What the search found, or null with no search on. */
  found: string | null
}) {
  const empty = folders.length === 0
  return (
    <ScreenPage>
      {/* The reading width sits inside the page's own column, so this list
          starts on the same left edge as every other screen. */}
      <div className="max-w-[980px]">
        <ScreenHead title="Documents" sentence={sentence} />

        {empty && !q ? null : (
          <div className="mt-5 flex flex-wrap items-center gap-x-4 gap-y-3">
            <SearchForm
              action={READING_LIST}
              id="documents-q"
              label="Search documents"
              placeholder="Search documents"
              q={q}
              className="max-sm:w-full"
            />
            {found ? (
              <NarrowedLine sentence={found} href={READING_LIST} all="Show every document" />
            ) : null}
          </div>
        )}

        {empty ? null : <FolderList label="Folders" folders={folders} manage={false} />}

        <p className={FOOTNOTE}>
          Need something that is not here?{' '}
          <Link href={REQUEST} className={MORE}>
            Send a request
          </Link>{' '}
          and your IT team will help directly.{' '}
          <Link href={HOME} className={MORE}>
            Back to home
          </Link>
          .
        </p>
      </div>
    </ScreenPage>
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

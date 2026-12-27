import Link from 'next/link'

/**
 * The plain screen kit: the pieces the dashboard home is made of, shared so
 * every signed in screen is built from the same ones. A page head with one
 * h1 and one sentence, a segmented row of filters with their counts, and a
 * real table on a glass panel. Small type, hairlines, nothing decorative.
 *
 * Presentation only. Nothing here fetches or decides anything.
 */

// Table cells. The alignment and the vertical padding are kept out of the
// shared part, so a variant never sets one property twice.
const HEAD =
  'border-b border-white/8 px-3 py-[9px] first:pl-[18px] last:pr-[18px] max-[359px]:px-2 max-[359px]:first:pl-3 max-[359px]:last:pr-3 text-[12.5px] font-medium whitespace-nowrap text-muted-foreground'
export const TH = `${HEAD} text-left`
export const TH_NUM = `${HEAD} text-right`
const CELL =
  'border-b border-white/8 px-3 align-middle first:pl-[18px] last:pr-[18px] max-[359px]:px-2 max-[359px]:first:pl-3 max-[359px]:last:pr-3'
// On a touch screen a row's link reaches 45px (TOUCH_ROOM below). The cell
// grows with it there, so the row is at least as tall as the reach and one
// row's link never lies over the next row's.
export const TD = `${CELL} py-2.5 pointer-coarse:py-3`
export const TD_NUM = `${TD} text-right whitespace-nowrap tabular-nums`
/** The one cell of a table with nothing to list. */
export const TD_EMPTY = `${CELL} text-secondary-foreground`
/** The last row of a table draws no line under itself: the panel's edge is there. */
export const LAST_ROW = '[&:last-child>td]:border-b-0'

export const H2 = 'text-[15px] font-semibold text-foreground'

// The one primary action of a screen. Not the shared primaryButton: that
// carries a 12px radius in the utilities layer, which beats the pill and
// draws a rectangle.
export const PILL =
  'pill-primary inline-flex items-center justify-center px-[18px] py-2.5 text-sm font-semibold whitespace-nowrap text-primary-foreground max-lg:min-h-11 pointer-coarse:min-h-11'

/** A second action beside the primary one. Quiet, same height. */
export const PILL_PLAIN =
  'glass inline-flex items-center justify-center rounded-full px-[18px] py-2.5 text-sm font-medium whitespace-nowrap text-secondary-foreground transition-colors duration-150 hover:text-foreground max-lg:min-h-11 pointer-coarse:min-h-11'

/** The same room for a finger on a wide touch screen: a tablet held sideways
 * is past the narrow breakpoint and is still touched, not pointed at. */
const TOUCH_ROOM = 'pointer-coarse:-my-3 pointer-coarse:inline-block pointer-coarse:py-3'

/** A link in running text or beside a title. Underlined, so it is not a link
 * by color alone. The padding and its negative margin give a thumb 44px
 * without moving a line. */
export const MORE =
  `text-[13px] text-secondary-foreground underline underline-offset-[3px] hover:text-foreground max-lg:-my-3 max-lg:inline-block max-lg:py-3 max-lg:leading-5 pointer-coarse:leading-5 ${TOUCH_ROOM}`

/** The name of a row, when it leads somewhere. Bold, underlined on hover and
 * on focus through the global ring. On a narrow screen the padding and its
 * negative margin give a thumb 44px without moving a line, and a name with
 * no spaces in it breaks instead of pushing the page sideways. */
export const ROW_NAME =
  `font-semibold text-foreground [overflow-wrap:anywhere] hover:underline max-lg:-my-3 max-lg:inline-block max-lg:py-3 ${TOUCH_ROOM}`

/** The line above a detail page's title that leads back to its list. */
export const CRUMB = 'mb-2 text-[13px] text-muted-foreground [overflow-wrap:anywhere]'

/** The quiet line under a table. */
export const FOOTNOTE = 'mt-3 px-3 text-[13px] text-muted-foreground'

/**
 * The frame of a plain screen: the page's one main landmark, which the skip
 * link in the root layout targets.
 */
export function ScreenPage({
  width = 'max-w-[1184px]',
  children,
}: {
  /** The content column's max width class. */
  width?: string
  children: React.ReactNode
}) {
  return (
    <main
      id="main-content"
      className={`mx-auto w-full ${width} flex-1 animate-fade-up px-8 pt-[26px] pb-[72px] max-md:px-4 max-md:pt-5`}
    >
      {children}
    </main>
  )
}

/**
 * The head of a screen: its one h1, one sentence saying where things stand,
 * and the screen's actions on the right.
 */
export function ScreenHead({
  title,
  sentence,
  children,
}: {
  title: string
  sentence?: React.ReactNode
  /** The actions, primary last. */
  children?: React.ReactNode
}) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-x-5 gap-y-3">
      <div className="min-w-0">
        <h1 className="text-[26px] leading-[1.15] font-bold tracking-[-0.022em] [overflow-wrap:anywhere] text-foreground">
          {title}
        </h1>
        {sentence ? (
          <p className="mt-1 text-[14px] text-pretty text-muted-foreground">
            {sentence}
          </p>
        ) : null}
      </div>
      {children ? (
        <div className="flex flex-none flex-wrap items-center gap-2">{children}</div>
      ) : null}
    </div>
  )
}

export type SegTab = {
  key: string
  label: string
  /** Left out for a choice that is not a count, such as List and Board. */
  count?: number
  href: string
  current: boolean
}

/**
 * A segmented row of filters. Each is a link, so the choice lives in the
 * address and works with no script. The one in force is marked for assistive
 * technology as well as by its lit background.
 */
export function SegTabs({
  label,
  tabs,
  className = 'mt-5',
}: {
  /** What the row filters, for a screen reader. */
  label: string
  tabs: SegTab[]
  className?: string
}) {
  return (
    <nav
      aria-label={label}
      // A long row wraps on a phone, and a full pill around two lines reads
      // as a blob, so there it takes a plain rounded corner.
      className={`glass-seg inline-flex max-w-full flex-wrap gap-0.5 p-[3px] ${
        tabs.length > 4 ? 'max-[700px]:rounded-[20px]' : ''
      } ${className}`}
    >
      {tabs.map((tab) => (
        <Link
          key={tab.key}
          href={tab.href}
          aria-current={tab.current ? 'true' : undefined}
          className={`inline-flex items-center gap-1 px-[13px] py-[5px] text-[13.5px] font-medium whitespace-nowrap transition-colors duration-150 max-lg:min-h-11 pointer-coarse:min-h-11 max-lg:px-4 max-[359px]:px-3 ${
            tab.current
              ? 'text-foreground'
              : 'text-muted-foreground hover:text-foreground'
          }`}
        >
          {tab.label}
          {tab.count === undefined ? null : (
            <>
              {' '}
              <span className="tabular-nums">{tab.count}</span>
            </>
          )}
        </Link>
      ))}
    </nav>
  )
}

/**
 * The glass panel a table sits on. It scrolls sideways on its own when a
 * table is wider than a phone, so the page never does.
 */
export function TablePanel({
  className = 'mt-3',
  children,
}: {
  className?: string
  children: React.ReactNode
}) {
  return <div className={`glass-panel overflow-x-auto ${className}`}>{children}</div>
}

/** A section's title with an optional link to its full page on the right. */
export function SectionHead({
  id,
  title,
  href,
  more,
  className = 'mt-[34px]',
}: {
  id: string
  title: string
  href?: string
  more?: string
  className?: string
}) {
  return (
    <div className={`flex items-center justify-between gap-3 ${className}`}>
      <h2 id={id} className={H2}>
        {title}
      </h2>
      {href && more ? (
        <Link href={href} className={MORE}>
          {more}
        </Link>
      ) : null}
    </div>
  )
}

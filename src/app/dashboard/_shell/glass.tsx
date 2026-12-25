import Link from 'next/link'

import { StatusText, type StatusTone } from '@/components/status-mark'

import { CableBackdrop } from './cable-backdrop'

/**
 * The glass kit: the pieces the redesigned screens share (Today, the staff
 * home). One very large headline that is the answer, glass panes over the
 * cable video, one blue pill per thing a person can do. Kept in one place so
 * the two screens cannot drift apart, and so the next screen to be redesigned
 * starts from the same parts.
 */

export const PANE = 'glass-pane rounded-[28px] p-8 max-md:rounded-3xl max-md:p-6'
export const PANE_TITLE =
  'font-display text-[clamp(24px,2.6vw,30px)] font-normal leading-[1.15] tracking-[-0.022em] text-balance text-foreground'
/** The panes that need nobody carry a smaller title than the ones that do. */
export const QUIET_TITLE =
  'font-display text-[21px] font-normal leading-[1.2] tracking-[-0.015em] text-foreground'
export const STATUS = 'text-[14.5px] font-medium'
const PILL =
  'inline-flex min-h-12 items-center justify-center rounded-full px-[26px] text-[15.5px] font-semibold transition-colors duration-150'
export const PILL_GO = `${PILL} pill-go bg-primary text-primary-foreground hover:bg-primary-hover`
export const PILL_QUIET = `${PILL} glass min-h-11 px-5 text-[14.5px] font-medium text-secondary-foreground hover:text-foreground`
/** A link that is a row's name: underlined, so it is not marked by color alone. */
export const ROW_LINK =
  'underline decoration-(--link-border) underline-offset-4 hover:decoration-current'

/** A paragraph inside a pane, and the quieter line under or beside it. */
export const BODY = 'text-[15.5px] leading-relaxed text-secondary-foreground'
export const QUIET = 'text-[14.5px] leading-relaxed text-muted-foreground'

/**
 * A form field on glass. 16px text, so a phone does not zoom on focus, and a
 * border that changes with focus on top of the global focus ring, never in
 * place of it.
 */
export const FIELD =
  'h-12 w-full rounded-[14px] border border-input bg-field px-4 text-[16px] text-field-text transition-colors placeholder:text-placeholder focus:border-(--ring) focus:bg-field-focus'
/** The same field for more than one line. */
export const FIELD_AREA =
  'min-h-32 w-full rounded-[14px] border border-input bg-field px-4 py-3 text-[16px] leading-relaxed text-field-text transition-colors placeholder:text-placeholder focus:border-(--ring) focus:bg-field-focus'
export const FIELD_LABEL = 'text-[14.5px] font-medium text-foreground'
export const FIELD_HINT = 'text-[14px] leading-relaxed text-muted-foreground'
/** What went wrong with a form, said above its fields. Give it role="alert". */
export const ALERT =
  'w-full rounded-[14px] border border-(--status-down) px-4 py-3 text-[14.5px] text-status-down'

/**
 * The frame of a glass screen: the backdrop, then the page's one main
 * landmark, which the skip link in the root layout targets.
 */
export function GlassPage({
  width = 'max-w-[1144px]',
  children,
}: {
  /** The content column's max width class. */
  width?: string
  children: React.ReactNode
}) {
  return (
    <div className="relative isolate flex flex-1 flex-col overflow-clip">
      <CableBackdrop />
      <main
        id="main-content"
        className={`mx-auto w-full ${width} flex-1 animate-fade-up px-8 pb-[72px] max-md:px-4`}
      >
        {children}
      </main>
    </div>
  )
}

/**
 * The hero: the page's h1 with the words it turns on lit in the accent, one
 * sentence under it, and an optional quiet line under that. The accent is a
 * piece of the title, so the sentence reads the same with the color gone.
 */
export function Hero({
  title,
  accent,
  subtitle,
  note,
}: {
  title: string
  accent: string | null
  subtitle: string
  note?: string | null
}) {
  const at = accent ? title.indexOf(accent) : -1
  return (
    <div className="py-[clamp(36px,7vh,76px)] text-center">
      <h1 className="font-display text-[clamp(44px,6.6vw,92px)] font-normal leading-[1.04] tracking-[-0.028em] text-balance text-foreground">
        {accent && at >= 0 ? (
          <>
            {title.slice(0, at)}
            <span className="text-accent-text">{accent}</span>
            {title.slice(at + accent.length)}
          </>
        ) : (
          title
        )}
      </h1>
      <p className="mx-auto mt-3.5 max-w-[36rem] text-[18px] leading-[1.7] text-pretty text-secondary-foreground max-md:text-[16.5px] max-md:leading-[1.6]">
        {subtitle}
      </p>
      {note ? (
        <p className="mt-3 text-[14.5px] text-muted-foreground">{note}</p>
      ) : null}
    </div>
  )
}

/** The rule and spacing between the rows of a pane. */
export const LINE_EDGE =
  'border-t border-border py-4 first:border-t-0 first:pt-0 last:pb-0'

/**
 * One line of a quiet pane: what it is, what happened, and its state.
 *
 * Three columns by default, which suits a wide pane of short names. With
 * `stacked`, the detail sits under the name and the state stays on the right:
 * for a narrow pane, or names that are whole sentences, where three columns
 * would wrap every name onto two lines.
 */
export function Line({
  name,
  detail,
  stacked = false,
  children,
}: {
  name: React.ReactNode
  detail: string
  stacked?: boolean
  children: React.ReactNode
}) {
  const nameEl = (
    <strong className="text-[17px] font-medium text-foreground">{name}</strong>
  )
  const detailEl = (
    <span className="text-[14.5px] text-muted-foreground">{detail}</span>
  )
  if (stacked) {
    return (
      <li
        className={`${LINE_EDGE} flex items-center justify-between gap-x-6 gap-y-2 max-sm:flex-col max-sm:items-start`}
      >
        <span className="flex min-w-0 flex-col gap-1">
          {nameEl}
          {detailEl}
        </span>
        <span className="flex-none">{children}</span>
      </li>
    )
  }
  return (
    <li
      className={`${LINE_EDGE} grid grid-cols-[minmax(0,1.2fr)_minmax(0,1.4fr)_200px] items-center gap-x-5 gap-y-1.5 max-sm:grid-cols-1`}
    >
      {nameEl}
      {detailEl}
      <span className="sm:justify-self-end">{children}</span>
    </li>
  )
}

export function LinesPane({
  id,
  title,
  note,
  as: Heading = 'h2',
  children,
}: {
  id: string
  title: string
  note?: React.ReactNode
  /** h3 when the pane sits inside a section that already has its h2. */
  as?: 'h2' | 'h3'
  children: React.ReactNode
}) {
  return (
    <section aria-labelledby={id} className={PANE}>
      <Heading id={id} className={`${QUIET_TITLE} mb-5`}>
        {title}
      </Heading>
      <ul>{children}</ul>
      {note ? (
        <p className="mt-5 border-t border-border pt-4 text-[14.5px] text-muted-foreground">
          {note}
        </p>
      ) : null}
    </section>
  )
}

/** The quiet doors at the foot of a glass screen. */
export function Doors({
  label,
  doors,
}: {
  label: string
  doors: ReadonlyArray<{ href: string; label: string }>
}) {
  return (
    <nav aria-label={label} className="mt-9 flex flex-wrap justify-center gap-2.5">
      {doors.map((d) => (
        <Link key={d.href} href={d.href} className={PILL_QUIET}>
          {d.label}
        </Link>
      ))}
    </nav>
  )
}

/** A state the admin should not miss: a shape, a word, and a sentence. */
export function Notice({
  tone,
  label,
  children,
  role,
}: {
  tone: StatusTone
  label: string
  children: React.ReactNode
  role?: 'status' | 'alert'
}) {
  return (
    <div
      role={role}
      className="glass-pane flex flex-wrap items-baseline gap-x-4 gap-y-1.5 rounded-[20px] px-6 py-4"
    >
      <StatusText tone={tone} label={label} className={STATUS} />
      <p className={`${BODY} min-w-0 flex-1 basis-[18rem]`}>{children}</p>
    </div>
  )
}

/** One named fact in a pane's list of facts. Goes inside a <dl>. */
export function Fact({ name, children }: { name: string; children: React.ReactNode }) {
  return (
    <div className={`${LINE_EDGE} flex flex-col gap-1`}>
      <dt className={QUIET}>{name}</dt>
      <dd className="text-[15.5px] text-foreground">{children}</dd>
    </div>
  )
}

/**
 * One of a small set of views or filters (a tab, a filter, a subscription),
 * drawn the way the Computers tab strip draws its tabs. The current one also
 * gets aria-current from its caller, so the choice is not carried by the
 * fill alone.
 */
export function choiceClass(active: boolean): string {
  return `rounded-full border px-3.5 py-1.5 text-[13px] font-medium transition-colors duration-150 ${
    active
      ? 'border-(--toggle-border) bg-(--ghost-hover-bg) text-foreground'
      : 'border-transparent text-muted-foreground hover:bg-(--ghost-hover-bg) hover:text-foreground'
  }`
}

/**
 * A labelled form field for a server rendered form: the label, the control,
 * and an optional hint. The caller gives the control the same `id`, and
 * `aria-describedby={`${id}-hint`}` when there is a hint, so the hint is read
 * with the field and is not part of its name.
 */
export function FormField({
  id,
  label,
  hint,
  className = '',
  children,
}: {
  id: string
  label: string
  hint?: string
  className?: string
  children: React.ReactNode
}) {
  return (
    <div className={`flex min-w-0 flex-col gap-2 ${className}`}>
      <label htmlFor={id} className={FIELD_LABEL}>
        {label}
      </label>
      {children}
      {hint ? (
        <p id={`${id}-hint`} className={FIELD_HINT}>
          {hint}
        </p>
      ) : null}
    </div>
  )
}

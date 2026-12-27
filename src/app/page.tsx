import { Show } from '@clerk/nextjs'
import Link from 'next/link'

import { StatusText } from '@/components/status-mark'
import { pageMeta } from '@/lib/meta'

import {
  ALSO,
  ALSO_LIVE,
  BUILT,
  EXAMPLE,
  HERO,
  ISSUES_URL,
  NOT_YET,
  PRICE,
  REPO_URL,
  SCREENS,
  START,
  type AlsoRow,
} from './_landing/copy'
import { WRAP } from './_landing/frame'
import { HeroBackground, HeroMotionToggle } from './_landing/hero-background'
import { LandingHeader } from './_landing/landing-header'
import { SHOTS, type ShotCut, type ShotId } from './_landing/shots'

/**
 * The public landing page.
 *
 * The idea is the product's own: every screen in Talvext opens with one
 * plain sentence that says where things stand. So the page is those
 * sentences, each set large above a picture of the screen it comes from,
 * and it is laid out the way the app is, with the name of a screen on the
 * left and what that screen says on the right.
 *
 * The pictures are the real screen components rendered with sample data
 * (see _landing/shots.ts), and every word is in _landing/copy.ts, where the
 * tests can hold it to the code.
 *
 * A server component. The two client parts are the header, for its phone
 * menu, and the hero's moving background with the button that stops it.
 */

export const metadata = pageMeta({
  title: 'Talvext: your office IT, in plain sentences',
  description: HERO.sub,
  path: '/',
})

// ---------------------------------------------------------------------------
// Shared class strings. Colors and shadows that need a literal value live in
// globals.css (.landing-shot, .landing-backdrop, .pill-primary, .glass-panel),
// so nothing here hardcodes one.

/** One label, one line, and room for a finger at every width. */
const BUTTON =
  'inline-flex min-h-11 items-center justify-center gap-[9px] rounded-full px-5 text-[15px] font-semibold whitespace-nowrap'
const BUTTON_LARGE = 'min-h-[52px] px-[22px] text-base sm:px-[26px]'
const GO = 'pill-primary text-primary-foreground'
const GHOST =
  'border border-(color:--ghost-border) text-ghost-text transition-colors duration-150 hover:border-(color:--ghost-border-hover) hover:bg-(--ghost-hover-bg)'

/** The quiet account link in the header. */
const ACCOUNT_LINK =
  'rounded-full px-3.5 py-2.5 text-[14.5px] font-medium whitespace-nowrap text-secondary-foreground transition-colors duration-150 hover:text-foreground pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center'

/** A link inside a sentence is underlined, never only tinted. On a touch
 * screen it gets finger room above and below without moving the line. */
const INLINE_LINK =
  'text-secondary-foreground underline decoration-1 underline-offset-[3px] transition-colors duration-150 hover:text-foreground max-lg:-my-3 max-lg:inline-block max-lg:py-3 pointer-coarse:-my-3 pointer-coarse:inline-block pointer-coarse:py-3'

/** From 1100px a section is two columns: the screen's name, then what it
 * says. Below that the name sits directly over the sentence. The scroll
 * margin keeps the name clear of the pinned header when a link jumps here. */
const SECTION = `${WRAP} scroll-mt-6 pt-[clamp(60px,7.5vw,108px)] min-[1100px]:grid min-[1100px]:grid-cols-[264px_minmax(0,1fr)]`
const NAME =
  'pb-3 text-[21px] leading-[1.15] font-bold tracking-[-0.022em] text-foreground min-[1100px]:sticky min-[1100px]:top-[92px] min-[1100px]:self-start min-[1100px]:pt-[9px] min-[1100px]:pr-6 min-[1100px]:pb-0 min-[1100px]:text-2xl'
const SAYS =
  'max-w-[25em] font-display text-[length:clamp(23px,2.85vw,38px)] leading-[1.17] font-medium tracking-[-0.022em] text-balance text-foreground'
const BODY = 'mt-5 max-w-[62ch] text-[17px] leading-[1.6] text-pretty text-muted-foreground'
const CAPTION = 'mt-3.5 max-w-[62ch] text-sm leading-[1.55] text-pretty text-muted-foreground'
/** The width the pictures, the table and the lists under a sentence share. */
const BLOCK = 'mt-9 max-w-[936px]'

const FOOT_LINK =
  'inline-flex min-h-8 items-center text-sm text-muted-foreground transition-colors duration-150 hover:text-foreground max-lg:min-h-11 max-lg:min-w-11 pointer-coarse:min-h-11 pointer-coarse:min-w-11'

// ---------------------------------------------------------------------------

const srcSet = (cut: ShotCut) => cut.files.map((f) => `${f.src} ${f.w}w`).join(', ')

/**
 * One product picture. A phone, a tablet and a wide screen each get the
 * layout the app really draws at that width, so there are three cuts, and
 * each cut comes at one and two device pixels. Every source carries its own
 * width and height, so the browser holds the right space before anything
 * has loaded.
 */
function Shot({
  id,
  alt,
  hero = false,
  more = false,
  children,
}: {
  id: ShotId
  alt: string
  /** The first picture: full width, and fetched first. */
  hero?: boolean
  /** The screen goes on below the picture, so the picture fades out. */
  more?: boolean
  /** The caption. */
  children?: React.ReactNode
}) {
  const { phone, tablet, desktop } = SHOTS[id]
  return (
    <figure className={hero ? 'mt-[clamp(40px,5vw,68px)]' : 'mt-9'}>
      <div
        className={`landing-shot max-sm:max-w-[440px] ${hero ? '' : 'max-w-[936px]'}`}
        data-more={more ? '' : undefined}
        data-hero={hero ? '' : undefined}
      >
        <picture>
          <source
            media="(max-width: 639px)"
            srcSet={srcSet(phone)}
            sizes="(max-width: 359px) calc(100vw - 32px), (max-width: 480px) calc(100vw - 40px), 440px"
            width={phone.width}
            height={phone.height}
          />
          <source
            media={`(max-width: ${hero ? 999 : 899}px)`}
            srcSet={srcSet(tablet)}
            sizes="calc(100vw - 64px)"
            width={tablet.width}
            height={tablet.height}
          />
          <img
            src={desktop.files[0].src}
            srcSet={srcSet(desktop)}
            sizes={
              hero
                ? '(min-width: 1264px) 1200px, calc(100vw - 64px)'
                : '(min-width: 1264px) 936px, (min-width: 1100px) calc(100vw - 328px), (min-width: 1000px) 936px, calc(100vw - 64px)'
            }
            width={desktop.width}
            height={desktop.height}
            alt={alt}
            className="block h-auto w-full"
            {...(hero ? { fetchPriority: 'high' as const } : { loading: 'lazy' as const })}
            decoding="async"
          />
        </picture>
      </div>
      {children ? (
        <figcaption className={`${CAPTION} ${hero ? 'min-[1100px]:ml-[264px]' : ''}`}>
          {children}
        </figcaption>
      ) : null}
    </figure>
  )
}

/** The rows of the "Also live" table. Below 760px the third column folds
 * under the name, so each row carries its plain words twice and shows one. */
function AlsoRows({ rows, live }: { rows: AlsoRow[]; live: boolean }) {
  return rows.map((row) => (
    <tr key={row.what} className="border-b border-white/[0.08] last:border-b-0">
      <td className="py-[13px] pr-3.5 pl-[18px] align-top">
        <StatusText
          tone={live ? 'up' : 'pending'}
          label={live ? ALSO.live : ALSO.notYet}
          className="text-[13.5px] font-medium whitespace-nowrap"
        />
      </td>
      <th scope="row" className="px-3.5 py-[13px] text-left align-top font-semibold text-foreground">
        {row.what}
        <span className="mt-[3px] block text-[13.5px] font-normal text-muted-foreground min-[760px]:hidden">
          {row.plain}
        </span>
      </th>
      <td className="py-[13px] pr-[18px] pl-3.5 align-top text-secondary-foreground max-[759px]:hidden">
        {row.plain}
      </td>
    </tr>
  ))
}

/** The mark GitHub uses for itself, beside the link that goes there. */
function GitHubMark() {
  return (
    <svg width="17" height="17" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" focusable="false">
      <path d="M12 2a10 10 0 0 0-3.16 19.49c.5.09.68-.22.68-.48v-1.7c-2.78.6-3.37-1.34-3.37-1.34-.45-1.16-1.11-1.47-1.11-1.47-.91-.62.07-.6.07-.6 1 .07 1.53 1.03 1.53 1.03.89 1.53 2.34 1.09 2.91.83.09-.65.35-1.09.63-1.34-2.22-.25-4.56-1.11-4.56-4.95 0-1.09.39-1.98 1.03-2.68-.1-.25-.45-1.27.1-2.65 0 0 .84-.27 2.75 1.02a9.5 9.5 0 0 1 5 0c1.91-1.29 2.75-1.02 2.75-1.02.55 1.38.2 2.4.1 2.65.64.7 1.03 1.59 1.03 2.68 0 3.85-2.35 4.7-4.57 4.95.36.31.68.92.68 1.85v2.74c0 .27.18.58.69.48A10 10 0 0 0 12 2z" />
    </svg>
  )
}

/** The one primary action, which depends on whether someone is signed in. */
function StartLink({ large = false }: { large?: boolean }) {
  const className = `${BUTTON} ${large ? BUTTON_LARGE : 'max-[359px]:px-3.5'} ${GO}`
  return (
    <>
      <Show when="signed-out">
        <Link href="/sign-up" className={className}>
          {HERO.primary}
        </Link>
      </Show>
      <Show when="signed-in">
        <Link href="/dashboard" className={className}>
          {HERO.primarySignedIn}
        </Link>
      </Show>
    </>
  )
}

const FOOTER = [
  {
    id: 'foot-product',
    label: 'Product',
    links: [
      { href: '#systems', label: 'Systems' },
      { href: '#support', label: 'Get support' },
      { href: '#documents', label: 'Documents' },
      { href: '#costs', label: 'Cloud costs' },
    ],
  },
  {
    id: 'foot-project',
    label: 'Project',
    links: [
      { href: '#built', label: 'How it is built' },
      { href: REPO_URL, label: 'Source on GitHub' },
      { href: '#price', label: 'Price' },
    ],
  },
  {
    id: 'foot-legal',
    label: 'Legal',
    links: [
      { href: '/terms', label: 'Terms' },
      { href: '/privacy', label: 'Privacy' },
      { href: '/accessibility', label: 'Accessibility' },
    ],
  },
]

export default function Home() {
  const year = new Date().getFullYear()

  return (
    <div className="relative flex flex-1 flex-col bg-background">
      <LandingHeader
        account={
          <>
            <Show when="signed-out">
              <Link href="/sign-in" className={ACCOUNT_LINK}>
                Sign in
              </Link>
            </Show>
            <Show when="signed-in">
              <Link href="/dashboard" className={ACCOUNT_LINK}>
                Dashboard
              </Link>
            </Show>
          </>
        }
        action={<StartLink />}
      />

      <main id="main-content">
        {/* Hero. The moving background sits behind this section only. */}
        <section id="top" className="relative">
          <div className="landing-backdrop" aria-hidden>
            <HeroBackground />
          </div>
          <div className={`${WRAP} relative z-[1] pt-[clamp(36px,6.4vw,84px)]`}>
            <h1 className="font-display text-[length:clamp(30px,9.3vw,104px)] leading-[0.98] font-semibold tracking-[-0.035em] text-foreground">
              {HERO.title.map((line) => (
                <span key={line} className="block whitespace-nowrap">
                  {line}{' '}
                </span>
              ))}
            </h1>
            <div className="relative mt-[clamp(22px,3vw,40px)] min-[1100px]:pl-[264px]">
              <div className="max-w-[640px]">
                <p className="text-[length:clamp(17px,1.55vw,20px)] leading-[1.55] text-pretty text-secondary-foreground">
                  {HERO.sub}
                </p>
                <div className="mt-7 flex flex-wrap gap-3">
                  <StartLink large />
                  <a href="#built" className={`${BUTTON} ${BUTTON_LARGE} ${GHOST}`}>
                    {HERO.secondary}
                  </a>
                </div>
                {/* One step brighter than a note elsewhere on the page: this
                    one sits on the moving background, and the quieter gray
                    fell under 4.5 to 1 on its brightest frame. */}
                <p className="mt-4 text-sm leading-[1.55] text-secondary-foreground">
                  {HERO.note}{' '}
                  <a href="#price" className={INLINE_LINK}>
                    {HERO.noteLink}
                  </a>
                  .
                </p>
              </div>
              <HeroMotionToggle
                pause={HERO.motion.pause}
                play={HERO.motion.play}
                className="mt-3 min-[1100px]:absolute min-[1100px]:right-0 min-[1100px]:-bottom-2 min-[1100px]:mt-0"
              />
            </div>
            <Shot id={HERO.shot} alt={HERO.alt} hero more>
              {HERO.captionLead} “{HERO.says}” {HERO.captionRest}
            </Shot>
          </div>
        </section>

        {SCREENS.map((screen) => (
          <section key={screen.id} id={screen.id} aria-labelledby={`h-${screen.id}`} className={SECTION}>
            <h2 id={`h-${screen.id}`} className={NAME}>
              {screen.name}
            </h2>
            <div className="min-w-0">
              <p className={SAYS}>{screen.says}</p>
              <p className={BODY}>{screen.body}</p>
              {screen.id === 'documents' ? (
                // An answer set in type, not a picture of a screen: the
                // assistant's screen has not been rebuilt in this look yet.
                <div
                  className={`${BLOCK} grid gap-x-12 gap-y-6 border-y border-border pt-7 pb-[30px] sm:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]`}
                >
                  <div>
                    <p className="text-[13.5px] font-medium text-muted-foreground">{EXAMPLE.askedBy}</p>
                    <blockquote className="hang-quote mt-2.5 font-display text-[length:clamp(21px,2.1vw,27px)] leading-[1.25] font-medium tracking-[-0.015em] text-foreground">
                      {EXAMPLE.question}
                    </blockquote>
                  </div>
                  <div>
                    <p className="text-[13.5px] font-medium text-muted-foreground">{EXAMPLE.answeredBy}</p>
                    <p className="mt-2.5 text-[17px] leading-[1.6] text-secondary-foreground">{EXAMPLE.answer}</p>
                    <p className="mt-3 text-sm leading-[1.55] text-muted-foreground">
                      {EXAMPLE.sourceLead}{' '}
                      <b className="font-semibold text-foreground">{EXAMPLE.source}</b>
                    </p>
                  </div>
                </div>
              ) : null}
              <Shot id={screen.id} alt={screen.alt} more={screen.more}>
                {screen.caption}
              </Shot>
            </div>
          </section>
        ))}

        <section id="live" aria-labelledby="h-live" className={SECTION}>
          <h2 id="h-live" className={NAME}>
            {ALSO.name}
          </h2>
          <div className="min-w-0">
            <p className={SAYS}>{ALSO.says}</p>
            <div className={`${BLOCK} glass-panel`}>
              <table aria-labelledby="h-live" className="w-full border-collapse text-[14.5px] leading-normal">
                <thead>
                  <tr className="border-b border-white/[0.08] text-left text-[12.5px] whitespace-nowrap text-muted-foreground">
                    <th scope="col" className="py-2.5 pr-3.5 pl-[18px] font-medium">
                      {ALSO.columns[0]}
                    </th>
                    <th scope="col" className="px-3.5 py-2.5 font-medium">
                      {ALSO.columns[1]}
                    </th>
                    <th scope="col" className="py-2.5 pr-[18px] pl-3.5 font-medium max-[759px]:hidden">
                      {ALSO.columns[2]}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  <AlsoRows rows={ALSO_LIVE} live />
                  <AlsoRows rows={NOT_YET} live={false} />
                </tbody>
              </table>
            </div>
          </div>
        </section>

        <section id="price" aria-labelledby="h-price" className={SECTION}>
          <h2 id="h-price" className={NAME}>
            {PRICE.name}
          </h2>
          <div className="min-w-0">
            <p className={SAYS}>{PRICE.says}</p>
            <div className={`${BLOCK} grid border-t border-border min-[760px]:grid-cols-2`}>
              <div className="pt-[26px] pb-[30px] min-[760px]:pt-7 min-[760px]:pr-11 min-[760px]:pb-1">
                <h3 className="text-[17px] leading-[1.35] font-semibold text-foreground">{PRICE.everyone.title}</h3>
                <p className="mt-2.5 text-base leading-[1.6] text-pretty text-muted-foreground">
                  {PRICE.everyone.body}
                </p>
                <div className="mt-[22px]">
                  <StartLink />
                </div>
              </div>
              <div className="border-t border-border pt-[26px] pb-1 min-[760px]:border-t-0 min-[760px]:border-l min-[760px]:pt-7 min-[760px]:pl-11">
                <h3 className="text-[17px] leading-[1.35] font-semibold text-foreground">{PRICE.nonprofits.title}</h3>
                <p className="mt-2.5 text-base leading-[1.6] text-pretty text-muted-foreground">
                  {PRICE.nonprofits.body}
                </p>
                <a href={ISSUES_URL} className={`${BUTTON} ${GHOST} mt-[22px]`}>
                  {PRICE.nonprofits.cta}
                </a>
              </div>
            </div>
          </div>
        </section>

        <section id="built" aria-labelledby="h-built" className={SECTION}>
          <h2 id="h-built" className={NAME}>
            {BUILT.name}
          </h2>
          <div className="min-w-0">
            <p className={SAYS}>{BUILT.says}</p>
            <dl className={`${BLOCK} border-t border-border`}>
              {BUILT.rows.map((row) => (
                <div
                  key={row.term}
                  className="grid gap-x-6 gap-y-1 border-b border-border py-[17px] text-[15.5px] leading-[1.6] sm:grid-cols-[216px_minmax(0,1fr)]"
                >
                  <dt className="font-semibold text-foreground">{row.term}</dt>
                  <dd className="text-pretty text-muted-foreground">
                    {row.body}
                    {row.link ? (
                      <>
                        {' '}
                        <Link href={row.link.href} className={INLINE_LINK}>
                          {row.link.label}
                        </Link>
                        .
                      </>
                    ) : null}
                  </dd>
                </div>
              ))}
            </dl>
            <figure className={BLOCK}>
              <div className="glass-panel">
                {/* Wraps on a phone and fits from there up, so it is never a
                    region that scrolls sideways. */}
                <pre className="px-[22px] py-5 font-mono text-[13px] leading-[1.7] text-secondary-foreground [tab-size:2] max-sm:px-4 max-sm:break-words max-sm:whitespace-pre-wrap">
                  <code>{BUILT.policy}</code>
                </pre>
              </div>
              <figcaption className={CAPTION}>{BUILT.policyCaption}</figcaption>
            </figure>
            <div className={`${BLOCK} flex flex-wrap items-center gap-x-7 gap-y-4`}>
              <p className="max-w-[52ch] flex-[1_1_320px] text-[17px] leading-[1.6] text-pretty text-secondary-foreground">
                {BUILT.trust}
              </p>
              <a href={REPO_URL} className={`${BUTTON} ${GHOST}`}>
                <GitHubMark />
                {BUILT.source}
              </a>
            </div>
          </div>
        </section>

        <section id="start" aria-labelledby="h-start" className={SECTION}>
          <h2 id="h-start" className={NAME}>
            {START.name}
          </h2>
          <div className="min-w-0">
            <p className={SAYS}>{START.says}</p>
            <p className={BODY}>{START.body}</p>
            <div className="mt-7 flex flex-wrap gap-3">
              <StartLink large />
            </div>
            <p className="mt-4 text-sm leading-[1.55] text-muted-foreground">{START.note}</p>
          </div>
        </section>
      </main>

      {/* The footer stands on the page's own solid ground, with space above
          it as padding inside that ground. */}
      <footer className="bg-background pt-[clamp(72px,8vw,112px)]">
        <div className="border-t border-border">
          <div className={`${WRAP} pt-11 pb-[52px] min-[1100px]:grid min-[1100px]:grid-cols-[264px_minmax(0,1fr)]`}>
            <div>
              <p className="font-display text-[19px] font-semibold tracking-[-0.02em] text-secondary-foreground">
                Talvext
              </p>
              <p className="mt-2 text-[13.5px] text-quiet">© {year} Talvext</p>
            </div>
            <div className="grid grid-cols-2 gap-x-6 gap-y-7 max-[1099px]:mt-8 sm:grid-cols-[repeat(3,minmax(0,200px))]">
              {FOOTER.map((group) => (
                <nav key={group.id} aria-labelledby={group.id}>
                  <p id={group.id} className="text-[13.5px] font-semibold text-secondary-foreground">
                    {group.label}
                  </p>
                  <ul className="mt-2">
                    {group.links.map((link) => (
                      <li key={link.href}>
                        {link.href.startsWith('/') ? (
                          <Link href={link.href} className={FOOT_LINK}>
                            {link.label}
                          </Link>
                        ) : (
                          <a href={link.href} className={FOOT_LINK}>
                            {link.label}
                          </a>
                        )}
                      </li>
                    ))}
                  </ul>
                </nav>
              ))}
            </div>
          </div>
        </div>
      </footer>
    </div>
  )
}

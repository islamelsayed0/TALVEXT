import { readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) =>
    createElement('a', { href, ...rest }, children),
}))

import { PRICING_TIERS } from '@/app/pricing/copy'
import { AuthFormSkeleton, AuthShell, AuthSlot } from '@/components/auth-shell'
import { pageMeta, siteUrl } from '@/lib/meta'
import { SHARE_COLORS, shareTitleSize } from '@/lib/share-image'
import { AUTH_COPY, clerkLocalization } from '@/lib/theme/clerk-localization'

/**
 * The sixteen look and feel rules, each held by a test where a test can hold
 * it. A rule that only a running browser can judge (a shift while loading, a
 * sideways scroll, a visible focus ring) is checked in
 * tests/e2e/accessibility.spec.mjs against the real app; what is here is
 * what the source alone can prove, so a change that breaks a rule fails
 * before it is ever looked at.
 *
 * Rules held elsewhere: contrast in tests/design-tokens.test.ts, the focus
 * ring in tests/a11y-foundation.test.ts.
 */

const ROOT = path.resolve(__dirname, '..')
const read = (file: string) => readFileSync(path.join(ROOT, file), 'utf8')
const css = read('src/app/globals.css')

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(path.join(ROOT, dir))) {
    const rel = path.join(dir, name)
    if (statSync(path.join(ROOT, rel)).isDirectory()) walk(rel, out)
    else out.push(rel)
  }
  return out
}

const sources = walk('src').filter((f) => /\.(tsx?|css)$/.test(f))

/**
 * The body of the first rule whose selector list starts with `selector`.
 * Give the whole first selector, with its trailing comma when the list goes
 * on, so `.glass` cannot match `.glass-accent`.
 */
function rule(selector: string): string {
  const start = css.indexOf(selector.endsWith(',') ? `\n  ${selector}\n` : `\n  ${selector} {`)
  if (start === -1) throw new Error(`rule not found: ${selector}`)
  const open = css.indexOf('{', start)
  let depth = 1
  let end = open + 1
  while (depth > 0 && end < css.length) {
    if (css[end] === '{') depth++
    if (css[end] === '}') depth--
    end++
  }
  if (depth > 0) throw new Error(`rule never closes: ${selector}`)
  return css.slice(open + 1, end - 1)
}

function token(name: string): string {
  const m = css.match(new RegExp(`--${name}:\\s*([^;]+);`))
  if (!m) throw new Error(`missing token --${name}`)
  return m[1].trim()
}

describe('alignment: one left edge on the screens before the app', () => {
  it('gives the content and the legal line the same column', () => {
    const html = renderToStaticMarkup(
      AuthShell({ footer: 'legal', width: 360, children: 'form' }),
    )
    const widths = [...html.matchAll(/max-width:(\d+)px/g)].map((m) => m[1])
    expect(widths).toEqual(['360', '360'])
  })

  it('left aligns the widget header and everything under the form', () => {
    expect(rule('.auth-shell .cl-headerTitle,')).toContain('text-align: left')
    expect(rule('.auth-shell .cl-footerAction,')).toContain('justify-content: flex-start')
  })

  // The same widget classes are used by the profile and organization
  // dialogs inside the app. Realigning those was never the point, so every
  // alignment rule carries the shell's own class.
  it('reaches only the screens before the app', () => {
    const html = renderToStaticMarkup(AuthShell({ children: 'form' }))
    expect(html).toMatch(/^<div class="auth-shell /)
    const unscoped = [...css.matchAll(/^ {2}(\.cl-(?:footerItem|footerAction|header)\b[^{]*)\{([^}]*)\}/gm)]
      .filter((m) => /text-align|justify-content|align-items|align-self/.test(m[2]))
      .map((m) => m[1].trim())
    expect(unscoped).toEqual([])
  })
})

describe('link previews: every page has its own title and picture', () => {
  const pages = sources.filter((f) => f.endsWith('page.tsx'))

  it('gives every page a title', () => {
    // A static block must set a title outright. A page that computes its
    // metadata is trusted to, and the two that do are covered by their own
    // tests.
    const missing = pages.filter((f) => {
      const src = read(f)
      if (/generateMetadata/.test(src)) return false
      const block = src.match(/export const metadata\b[\s\S]*?\n(?:\}\)?;?|.*\};?)\n/)
      return !block || !/title:/.test(block[0])
    })
    expect(missing).toEqual([])
  })

  it('never uses one static title for two pages', () => {
    const seen = new Map<string, string>()
    const clashes: string[] = []
    for (const f of pages) {
      const m = read(f).match(/title:\s*['"]([^'"]+)['"]/)
      if (!m) continue
      const other = seen.get(m[1])
      if (other) clashes.push(`${m[1]}: ${other} and ${f}`)
      seen.set(m[1], f)
    }
    expect(clashes).toEqual([])
  })

  // Every route a signed out visitor can open and share.
  const PUBLIC = [
    'src/app',
    'src/app/pricing',
    'src/app/(legal)/privacy',
    'src/app/(legal)/terms',
    'src/app/(legal)/accessibility',
    'src/app/sign-in',
    'src/app/sign-up',
    'src/app/status/[slug]',
  ]

  it.each(PUBLIC)('%s has its own preview picture', (dir) => {
    const file = read(`${dir}/opengraph-image.tsx`)
    expect(file).toContain('renderShareImage')
    expect(file).toMatch(/export const alt = '[^']+'/)
  })

  // A page's own Open Graph block replaces the one it would have inherited,
  // picture included. Next attaches a picture only from the page's own
  // folder, and the sign in and sign up pages sit one catch all folder below
  // theirs, so they have to name it. Without this they had a picture at the
  // address and no tag pointing to it.
  it.each([
    ['src/app/sign-in/[[...sign-in]]/page.tsx', '/sign-in/opengraph-image'],
    ['src/app/sign-up/[[...sign-up]]/page.tsx', '/sign-up/opengraph-image'],
  ])('%s names its picture, which is not in its own folder', (file, url) => {
    expect(read(file)).toContain(`image: { url: "${url}"`)
  })

  it('puts a named picture in both preview formats, with its size', () => {
    const meta = pageMeta({
      title: 'Sign in — Talvext',
      description: 'Sign in.',
      path: '/sign-in',
      image: { url: '/sign-in/opengraph-image', alt: 'Sign in to Talvext' },
    })
    const picture = { url: '/sign-in/opengraph-image', alt: 'Sign in to Talvext', width: 1200, height: 630, type: 'image/png' }
    expect(meta.openGraph?.images).toEqual([picture])
    expect(meta.twitter?.images).toEqual([picture])
  })

  it('leaves the picture to the folder when none is named', () => {
    const meta = pageMeta({ title: 'Pricing — Talvext', description: 'Plans.', path: '/pricing' })
    expect(meta.openGraph).not.toHaveProperty('images')
    expect(meta.twitter).not.toHaveProperty('images')
  })

  // The status picture is the same for every organization and looks nothing
  // up. One that carried the organization's name would answer for a slug
  // whose page answers 404.
  it('never puts an organization in the status picture', () => {
    const file = read('src/app/status/[slug]/opengraph-image.tsx')
    expect(file).not.toMatch(/getStatusPage|params|@\/lib\/db/)
  })

  it('names the organization in the status title only once the page is public', () => {
    const page = read('src/app/status/[slug]/page.tsx')
    expect(page).toContain("if (!isPublicStatusPage(page)) return { title: 'Status' }")
    expect(page).toContain('if (!isPublicStatusPage(page)) notFound()')
  })

  it('fills the preview title and text from the same strings as the tab', () => {
    const meta = pageMeta({ title: 'Pricing — Talvext', description: 'Plans.', path: '/pricing' })
    expect(meta.openGraph).toMatchObject({ title: 'Pricing — Talvext', description: 'Plans.', url: '/pricing' })
    expect(meta.twitter).toMatchObject({ card: 'summary_large_image', title: 'Pricing — Talvext' })
    expect(meta.alternates).toEqual({ canonical: '/pricing' })
  })

  it('answers as the production domain in production', () => {
    expect(
      siteUrl({ VERCEL_ENV: 'production', VERCEL_PROJECT_PRODUCTION_URL: 'example.com', VERCEL_URL: 'x.vercel.app' }).href,
    ).toBe('https://example.com/')
  })

  // Vercel sets the production domain on a preview too. A preview that used
  // it would send every shared link, and its canonical address, to production.
  it('answers as its own deployment on a preview', () => {
    expect(
      siteUrl({ VERCEL_ENV: 'preview', VERCEL_PROJECT_PRODUCTION_URL: 'example.com', VERCEL_URL: 'x.vercel.app' }).href,
    ).toBe('https://x.vercel.app/')
  })

  it('answers on its own port locally', () => {
    expect(siteUrl({}).href).toBe('http://localhost:3000/')
    expect(siteUrl({ PORT: '4000' }).href).toBe('http://localhost:4000/')
    expect(read('src/app/layout.tsx')).toContain('metadataBase: siteUrl()')
  })

  it('draws the picture in the brand colors', () => {
    expect(SHARE_COLORS.background).toBe(token('background'))
    expect(SHARE_COLORS.foreground).toBe(token('foreground'))
    expect(SHARE_COLORS.muted).toBe(token('muted-foreground'))
    expect(SHARE_COLORS.mark).toBe(token('mark-ring'))
    const gradient = token('accent-gradient')
    expect(gradient).toContain(SHARE_COLORS.tileFrom)
    expect(gradient).toContain(SHARE_COLORS.tileTo)
  })

  // Every title in a picture is written in this codebase. The longest one,
  // rendered, takes 0.44 of its size per letter; at 0.48, for margin, each
  // has to fit the picture's 1000 pixel title line.
  it('sets every title at a size that fits its line', () => {
    const titles = PUBLIC.map((dir) => read(`${dir}/opengraph-image.tsx`).match(/title: '([^']+)'/)?.[1])
    expect(titles.every(Boolean)).toBe(true)
    for (const title of titles as string[]) {
      expect(title.length * shareTitleSize(title) * 0.48).toBeLessThanOrEqual(1000)
    }
  })
})

describe('animation: smooth or removed', () => {
  it('honors the reduced motion setting, for every element', () => {
    const block = css.match(/@media \(prefers-reduced-motion: reduce\) \{\s*\*,\s*\*::before,\s*\*::after \{([^}]+)\}/)
    expect(block).not.toBeNull()
    expect(block![1]).toMatch(/animation-duration: 0\.001ms !important/)
    expect(block![1]).toMatch(/transition-duration: 0\.001ms !important/)
  })

  it('keeps the loading placeholder still', () => {
    expect(rule('.auth-skeleton-block')).not.toMatch(/animation|transition/)
  })
})

describe('grays: one family', () => {
  // Every neutral leans warm: red at least green, green at least blue.
  it.each(['background', 'foreground', 'secondary-foreground', 'muted-foreground', 'quiet', 'link', 'card'])(
    '--%s is a warm gray',
    (name) => {
      const hex = token(name)
      expect(hex).toMatch(/^#[0-9a-f]{6}$/)
      const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16))
      expect(r).toBeGreaterThanOrEqual(g)
      expect(g).toBeGreaterThanOrEqual(b)
    },
  )
})

describe('wrapping: button labels and short headings stay on one line', () => {
  it('keeps every pricing button label short enough for the narrowest card', () => {
    for (const tier of PRICING_TIERS) {
      expect(tier.cta.label.length).toBeLessThanOrEqual(14)
    }
    // The label is set not to wrap, and the second half of the old label is
    // a note under the button.
    expect(read('src/app/pricing/page.tsx')).toMatch(/className="[^"]*whitespace-nowrap[^"]*"\s*>\s*\{tier\.cta\.label\}/)
    expect(PRICING_TIERS.some((t) => t.cta.note === 'Then upgrade inside.')).toBe(true)
  })

  // A display size with a floor above what a 320px phone can hold wraps the
  // heading. Each of these was measured: the floor is the largest size at
  // which its longest heading still fits on one line at 320px.
  it.each([
    // The landing headline is two lines, each set not to wrap. The longer,
    // "in plain sentences.", is 256px wide at the 30px floor, and a 320px
    // phone gives it 288. The names of the sections under it are a fixed
    // 21px and at most fifteen letters, so they need no scale of their own.
    ['src/app/page.tsx', 'text-[length:clamp(30px,9.3vw,104px)]'],
    ['src/app/page.tsx', 'pb-3 text-[21px] leading-[1.15] font-bold'],
    ['src/app/(legal)/ui.tsx', 'text-[length:clamp(24px,max(5vw,min(7.5vw,30px)),42px)]'],
    ['src/app/dashboard/_shell/glass.tsx', 'text-[length:clamp(34px,max(6.6vw,min(11vw,44px)),92px)]'],
  ])('%s scales its heading down for a phone', (file, size) => {
    expect(read(file)).toContain(size)
  })

  it('scales the sign in heading the same way', () => {
    expect(rule('.cl-headerTitle,')).toContain('font-size: clamp(20px, 6.4vw, 26px)')
  })
})

describe('gradients: soft, with no stripes', () => {
  it('lays a grain over the wide page lights', () => {
    // The token holds a data address, whose own semicolon ends token().
    expect(css).toMatch(/--grain: url\('data:image\/svg\+xml[^\n]*feTurbulence/)
    const lit = rule('.dash-lit')
    expect(lit.indexOf('var(--grain)')).toBeGreaterThan(-1)
    expect(lit.indexOf('var(--grain)')).toBeLessThan(lit.indexOf('radial-gradient'))
  })
})

describe('code text: a slashed zero', () => {
  it('sets it on every kind of code text, and keeps it under tabular figures', () => {
    const m = css.match(/code,\s*pre,\s*kbd,\s*samp,\s*\.font-mono \{([^}]+)\}/)
    expect(m).not.toBeNull()
    expect(m![1]).toContain('font-variant-numeric: slashed-zero')
    expect(m![1]).toContain('--tw-slashed-zero: slashed-zero')
  })
})

describe('thin weights: none', () => {
  it('uses no weight under regular anywhere', () => {
    const thin = sources.filter((f) =>
      /\bfont-(thin|extralight|light)\b|font-weight:\s*[123]00\b/.test(read(f)),
    )
    expect(thin).toEqual([])
  })
})

describe('nothing jumps while the page loads', () => {
  it('holds the place of the sign in widget from the first frame', () => {
    const html = renderToStaticMarkup(AuthSlot({ minHeight: 444, children: 'x' }))
    expect(html).toContain('min-height:444px')
    for (const page of ['src/app/sign-in/[[...sign-in]]/page.tsx', 'src/app/sign-up/[[...sign-up]]/page.tsx']) {
      const src = read(page)
      expect(src).toContain('<AuthSlot minHeight={SLOT_HEIGHT}>')
      expect(src).toContain('fallback={<AuthFormSkeleton')
      // The held height is the form's own, measured: a small number here
      // would hold nothing.
      const held = Number(src.match(/const SLOT_HEIGHT = (\d+);/)?.[1])
      expect(held).toBeGreaterThanOrEqual(440)
    }
  })

  it('hangs the column from the top, so a taller form cannot move the heading', () => {
    const html = renderToStaticMarkup(AuthShell({ children: 'form' }))
    expect(html).not.toMatch(/<main[^>]*justify-center/)
    expect(html).toMatch(/<main[^>]*id="main-content"/)
  })

  it('shows the same heading before and after the widget mounts, as the one h1', () => {
    const html = renderToStaticMarkup(createElement(AuthFormSkeleton, AUTH_COPY.signUp))
    expect(html.match(/<h1/g)).toHaveLength(1)
    expect(html).toContain(`<h1 class="auth-title">${AUTH_COPY.signUp.title}</h1>`)
    expect(html).toContain(AUTH_COPY.signUp.subtitle)
    // The widget's heading comes from the same object, so the words cannot
    // change between the two.
    expect(clerkLocalization.signUp.start).toBe(AUTH_COPY.signUp)
    expect(clerkLocalization.signIn.start).toBe(AUTH_COPY.signIn)
  })

  it('hides the placeholder blocks from assistive technology and says it is loading', () => {
    const html = renderToStaticMarkup(createElement(AuthFormSkeleton, AUTH_COPY.signIn))
    // The status role is on the loading line alone, so the heading is not
    // read out again as part of an announcement.
    expect(html).toMatch(/<p class="sr-only" role="status">Loading the form\.<\/p>/)
    expect(html).toMatch(/aria-hidden="true" class="auth-skeleton-blocks"/)
  })
})

describe('shadows under colored things carry the color', () => {
  it('has no plain black shadow under the blue pill', () => {
    const accent = rule('.glass-accent')
    expect(accent).not.toMatch(/rgba\(0, 0, 0/)
    expect(accent).toContain('rgba(61, 139, 255')
  })
})

describe('opening quote marks hang outside the text edge', () => {
  it('hangs them on headings and quotations, with a fallback class', () => {
    expect(css).toMatch(/h1,\s*h2,\s*h3,\s*h4,\s*blockquote,\s*q \{\s*hanging-punctuation: first;/)
    expect(rule('.hang-quote')).toContain('text-indent: -0.42em')
  })
})

describe('the sign in form says what each field is', () => {
  it('shows the field labels', () => {
    const label = rule('.cl-formFieldLabel')
    expect(label).not.toMatch(/clip|position: absolute|width: 1px/)
  })

  it('underlines the link that sits in a sentence', () => {
    expect(rule('.cl-footerActionLink')).toContain('text-decoration: underline')
  })
})

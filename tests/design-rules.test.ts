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

/** The body of the first rule whose selector line starts with `selector`. */
function rule(selector: string): string {
  const start = css.indexOf(`\n  ${selector} {`)
  if (start === -1) throw new Error(`rule not found: ${selector}`)
  const open = css.indexOf('{', start)
  let depth = 1
  let end = open + 1
  while (depth > 0) {
    if (css[end] === '{') depth++
    if (css[end] === '}') depth--
    end++
  }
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
    expect(rule('.cl-headerTitle,\n  .auth-title')).toContain('text-align: left')
    expect(css).toMatch(/\.cl-footerItem \* \{[^}]*justify-content: flex-start/)
  })
})

describe('link previews: every page has its own title and picture', () => {
  const pages = sources.filter((f) => f.endsWith('page.tsx'))

  it('gives every page a title', () => {
    const missing = pages.filter(
      (f) => !/export const metadata|generateMetadata/.test(read(f)),
    )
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

  it('fills the preview title and text from the same strings as the tab', () => {
    const meta = pageMeta({ title: 'Pricing — Talvext', description: 'Plans.', path: '/pricing' })
    expect(meta.openGraph).toMatchObject({ title: 'Pricing — Talvext', description: 'Plans.', url: '/pricing' })
    expect(meta.twitter).toMatchObject({ card: 'summary_large_image', title: 'Pricing — Talvext' })
    expect(meta.alternates).toEqual({ canonical: '/pricing' })
  })

  it('resolves picture paths against the production domain, then the deployment', () => {
    expect(siteUrl({ VERCEL_PROJECT_PRODUCTION_URL: 'example.com', VERCEL_URL: 'x.vercel.app' }).href).toBe('https://example.com/')
    expect(siteUrl({ VERCEL_URL: 'x.vercel.app' }).href).toBe('https://x.vercel.app/')
    expect(siteUrl({}).href).toBe('http://localhost:3000/')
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

  it('steps a long title down instead of letting it run off', () => {
    expect(shareTitleSize('Pricing')).toBeGreaterThan(shareTitleSize('One calm place for your systems'))
  })
})

describe('animation: smooth or removed', () => {
  it('honors the reduced motion setting', () => {
    expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\)/)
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
    ['src/app/page.tsx', 'text-[length:clamp(36px,11vw,132px)]'],
    ['src/app/page.tsx', 'text-[length:clamp(22px,min(7vw,max(30px,4vw)),46px)]'],
    ['src/app/(legal)/ui.tsx', 'text-[length:clamp(24px,max(5vw,min(7.5vw,30px)),42px)]'],
    ['src/app/dashboard/_shell/glass.tsx', 'text-[length:clamp(34px,max(6.6vw,min(11vw,44px)),92px)]'],
  ])('%s scales its heading down for a phone', (file, size) => {
    expect(read(file)).toContain(size)
  })

  it('scales the sign in heading the same way', () => {
    expect(rule('.cl-headerTitle,\n  .auth-title')).toContain('font-size: clamp(20px, 6.4vw, 26px)')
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
    expect(clerkLocalization.signUp.start.title).toBe(AUTH_COPY.signUp.title)
    expect(clerkLocalization.signIn.start.title).toBe('Sign in to Talvext')
  })

  it('hides the placeholder blocks from assistive technology and says it is loading', () => {
    const html = renderToStaticMarkup(createElement(AuthFormSkeleton, AUTH_COPY.signIn))
    expect(html).toContain('role="status"')
    expect(html).toContain('Loading the form.')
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

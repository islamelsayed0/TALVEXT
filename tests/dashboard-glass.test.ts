import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

/**
 * The glass finish on the signed in screens. The look these tests hold is the
 * one the owner approved on the local preview (docs/DECISIONS.md, 2026-12-26,
 * newest entry): the rail, the count strip, the filter and the tables are
 * panes of glass over a softly lit page. What keeps that honest is the
 * contrast test at the bottom, not a rule about where glass may go.
 */
const shell = readFileSync('src/app/dashboard/_shell/dashboard-shell.tsx', 'utf8')
const css = readFileSync('src/app/globals.css', 'utf8')
const home = readFileSync('src/app/dashboard/_home/ui.tsx', 'utf8')
// The pieces every signed in screen shares, the dashboard among them.
const kit = readFileSync('src/app/dashboard/_shell/table.tsx', 'utf8')

/** The body of one CSS rule or at rule, from its opening text to its matching brace. */
function block(source: string, opening: string): string {
  const start = source.indexOf(opening)
  if (start === -1) return ''
  let depth = 0
  for (let i = source.indexOf('{', start); i < source.length; i++) {
    if (source[i] === '{') depth++
    if (source[i] === '}' && --depth === 0) return source.slice(start, i + 1)
  }
  return ''
}

describe('the glass frame', () => {
  it('puts glass on the rail, the drawer and the narrow top bar', () => {
    expect(shell).toMatch(/<aside[\s\S]{0,160}glass-rail/)
    expect(shell).toContain('glass-drawer')
    expect(shell).toContain('glass-bar sticky top-0')
    // Phone layout holds until 1024px: at 768 the open rail left 458px of page.
    expect(shell).toMatch(/glass-bar sticky top-0[^"]*lg:hidden/)
    expect(shell).not.toMatch(/\bmd:/)
  })

  it('lights the page behind the glass instead of leaving it flat', () => {
    expect(shell).toContain('dash-lit')
    expect(block(css, '.dash-lit {')).toContain('radial-gradient')
    // The lit background still starts from the page color token.
    expect(block(css, '.dash-lit {')).toContain('var(--background)')
  })

  it('makes the count strip, the filter and all four tables panes of glass', () => {
    expect(home).toMatch(/aria-label="Counts"\s+className="glass-panel/)
    expect(home).toMatch(/aria-label="Filter what needs your attention"\s+className="glass-seg/)
    // The pane is the wrapper, so its shadow is not cut and a wide table
    // scrolls inside it.
    expect(home.match(/<div className="glass-panel mt-3 overflow-x-auto">\s*<table/g)).toHaveLength(4)
  })

  it('keeps a space between a filter choice and its count', () => {
    // The choice is a flex row, which swallows the space typed between the
    // word and the number. Without a gap it reads All4.
    expect(home).toMatch(/inline-flex items-center gap-1 px-\[13px\]/)
  })

  it('draws the one primary action as the approved pill', () => {
    expect(block(css, '.pill-primary {')).toContain('border-radius: 999px')
    // The shared button's own radius sits in a later layer and would win.
    const pill = /export const PILL =\s*'([^']+)'/.exec(kit)?.[1] ?? ''
    expect(pill).toContain('pill-primary')
    expect(pill).not.toMatch(/rounded-|bg-primary/)
    // The dashboard takes its pill from the kit, and never the old button.
    expect(home).toMatch(/import \{[^}]*\bPILL\b[^}]*\} from '\.\.\/_shell\/table'/)
    expect(home).not.toMatch(/import \{[^}]*primaryButton/)
    expect(kit).not.toMatch(/primaryButton'|import \{[^}]*primaryButton/)
    expect(block(css, '.pill-primary:hover {')).toContain('brightness')
  })

  it('gives someone who asked for less transparency a solid frame', () => {
    const reduced = block(css, '@media (prefers-reduced-transparency: reduce)')
    for (const name of ['.glass-rail', '.glass-drawer', '.glass-bar', '.glass-panel', '.glass-seg']) {
      expect(reduced).toContain(name)
    }
    expect(reduced).toContain('backdrop-filter: none')
    expect(reduced).toContain('var(--card)')
  })

  it('sizes the touch controls of the narrow layout at 44px', () => {
    // The menu button, and every row of the drawer.
    expect(shell).toMatch(/aria-label="Open menu"[\s\S]{0,220}h-11 w-11/)
    expect(shell.match(/max-lg:min-h-11/g)?.length).toBe(3)
    // On the page itself: each filter choice. In the kit every screen
    // shares: the primary action, the quiet one beside it, and a filter.
    expect(home.match(/max-lg:min-h-11/g)?.length).toBe(1)
    expect(kit.match(/max-lg:min-h-11/g)?.length).toBe(3)
    // A link beside a section title grows without moving a line.
    expect(kit).toContain('max-lg:-my-3 max-lg:inline-block max-lg:py-3 max-lg:leading-5')
  })

  it('writes the prefixed blur before the unprefixed one, so the build keeps both', () => {
    // The production minifier drops whichever of the pair comes first when
    // the prefixed one is last, which leaves Chrome with no blur.
    for (const opening of ['.glass-rail,', '.glass-seg {', '.glass-bar {', '@media (prefers-reduced-transparency: reduce)']) {
      const rule = block(css, opening)
      const prefixed = rule.indexOf('-webkit-backdrop-filter')
      const plain = rule.search(/[^-]backdrop-filter/)
      expect(prefixed).toBeGreaterThan(-1)
      expect(plain).toBeGreaterThan(prefixed)
    }
  })

  it('still marks the current choice and the primary action in high contrast mode', () => {
    const forced = block(css, '@media (forced-colors: active)')
    expect(forced).toContain('.glass-seg [aria-current]:not(:focus-visible)')
    expect(forced).toContain('.nav-item[aria-current="page"]:not(:focus-visible)')
    expect(forced).toContain('outline: 2px solid CanvasText')
    expect(forced).toMatch(/\.pill-primary \{\s*border: 1px solid ButtonText/)
    // And the filled status shapes survive it.
    const mark = readFileSync('src/components/status-mark.tsx', 'utf8')
    expect(mark).toContain("tone === 'pending' ? '' : 'forced-colors:bg-[CanvasText]'")
  })

  it('marks the current choice with a ring, not with lift alone', () => {
    for (const opening of ['.glass-rail .nav-item[aria-current="page"],', '.glass-seg [aria-current] {']) {
      expect(block(css, opening)).toContain('inset 0 0 0 1px rgba(255, 255, 255, 0.42)')
    }
  })

  it('keeps the assistant bottom right on a narrow screen, clear of the phone\'s bottom edge', () => {
    const ask = readFileSync('src/app/dashboard/_shell/ask-talvext-widget.tsx', 'utf8')
    expect(ask).toContain('bottom-[max(1.5rem,env(safe-area-inset-bottom))]')
    expect(ask).toContain('max-lg:bottom-[calc(1rem+env(safe-area-inset-bottom))]')
    expect(ask).toContain('max-lg:right-[max(1rem,env(safe-area-inset-right))]')
    // It was moved into the top bar once, on a reviewer's advice. It stays put.
    expect(ask).not.toContain('max-lg:top-')
    expect(ask).not.toContain('max-lg:bottom-auto')
  })

  it('leaves room under the last row on a narrow screen for the assistant and the bottom edge', () => {
    expect(shell).toMatch(
      /\{children\}[\s\S]*?aria-hidden="true"\s+className="h-\[calc\(5rem\+env\(safe-area-inset-bottom\)\)\] flex-none lg:hidden"/,
    )
  })

  it('opens the menu as a dialog above everything, with the page behind it inert', () => {
    expect(shell).toMatch(/role="dialog"\s+aria-modal="true"\s+aria-label="Menu"\s+className="fixed inset-0 z-\[60\] lg:hidden"/)
    expect(shell).toContain('inert={mobileOpen}')
    expect(shell).toContain("if (e.key === 'Escape') setMobileOpen(false)")
    expect(shell).toContain('{mobileOpen ? null : (')
  })

  it('lets the menu scroll inside itself on a short screen', () => {
    expect(shell).toMatch(/aria-label="Primary"\s+className="[^"]*min-h-0[^"]*overflow-y-auto/)
  })

  it('never drops the focus ring to make the glass cleaner', () => {
    expect(shell).not.toContain('outline-none')
    expect(home).not.toContain('outline-none')
  })
})

/**
 * Glass is only allowed because text on it stays readable. This works the
 * worst case out from the stylesheet's own numbers: the brightest the page
 * gets under a pane, with the palest fill a pane has, under the dimmest text
 * a pane carries. Raise a glow or thicken the fill past the limit and this
 * fails before a person has to squint.
 */
describe('text on glass', () => {
  const hex = (name: string) => {
    const m = new RegExp(`--${name}:\\s*#([0-9a-f]{6})`).exec(css)
    if (!m) throw new Error(`no ${name} token`)
    return [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16))
  }
  const over = (base: number[], top: number[], alpha: number) =>
    base.map((c, i) => c + (top[i] - c) * alpha)
  const luminance = (rgb: number[]) => {
    const [r, g, b] = rgb.map((c) => {
      const v = c / 255
      return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
    })
    return 0.2126 * r + 0.7152 * g + 0.0722 * b
  }
  const contrast = (a: number[], b: number[]) => {
    const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
    return (hi + 0.05) / (lo + 0.05)
  }

  it('keeps the dimmest text on a pane at 4.5 to 1 where the page is brightest', () => {
    const lit = block(css, '.dash-lit {')
    // The strongest glow: its color, its strength, and how far above the
    // screen its center sits. It can never be seen at full strength.
    const glow = /at 6% -8%, rgba\((\d+), (\d+), (\d+), ([\d.]+)\), transparent (\d+)%/.exec(lit)
    expect(glow).not.toBeNull()
    const [r, g, b, strength, stop] = glow!.slice(1).map(Number)
    const height = Number(/radial-gradient\(\d+vw (\d+)vh at 6% -8%/.exec(lit)![1])
    const atTopEdge = strength * (1 - 8 / height / (stop / 100))

    const pane = block(css, '.glass-rail,')
    const gradient = /background: linear-gradient\(([\s\S]*?)\);/.exec(pane)![1]
    const fill = Math.max(...[...gradient.matchAll(/rgba\(255, 255, 255, ([\d.]+)\)/g)].map((m) => Number(m[1])))
    expect(fill).toBeLessThanOrEqual(0.08)

    const page = over(hex('background'), [r, g, b], atTopEdge)
    const surface = over(page, [255, 255, 255], fill)
    expect(contrast(hex('muted-foreground'), surface)).toBeGreaterThanOrEqual(4.5)
    expect(contrast(hex('foreground'), surface)).toBeGreaterThanOrEqual(7)
  })
})

describe('focus is never hidden by what floats over the page', () => {
  // WCAG 2.2 has its own rule for this (focus not obscured). The assistant
  // button is fixed over the bottom right of every screen and the top bar is
  // stuck over the top of a narrow one, so the column that scrolls keeps room
  // for both whenever it brings a focused control into view.
  it('keeps scroll room at the bottom for the assistant button, at every width', () => {
    const column = /className="(flex min-w-0 flex-1 flex-col overflow-y-auto[^"]*)"/.exec(shell)
    expect(column).not.toBeNull()
    const classes = column![1].split(/\s+/)
    expect(classes).toContain('scroll-pb-[88px]')
    expect(classes).toContain('max-lg:scroll-pt-[72px]')
  })
})

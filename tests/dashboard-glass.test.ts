import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

/**
 * The glass finish on the signed in frame. The rule these tests hold is the
 * one in docs/DECISIONS.md (2026-12-26): glass is for the navigation layer,
 * never for a surface that is read at length.
 */
const shell = readFileSync('src/app/dashboard/_shell/dashboard-shell.tsx', 'utf8')
const css = readFileSync('src/app/globals.css', 'utf8')
const home = readFileSync('src/app/dashboard/_home/ui.tsx', 'utf8')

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
  })

  it('lights the page behind the glass instead of leaving it flat', () => {
    expect(shell).toContain('dash-lit')
    expect(block(css, '.dash-lit {')).toContain('radial-gradient')
    // The lit background still starts from the page color token.
    expect(block(css, '.dash-lit {')).toContain('var(--background)')
  })

  it('keeps what is read at length on solid surfaces', () => {
    expect(home).not.toMatch(/glass-(rail|drawer|bar|pane)/)
    expect(home).not.toContain('backdrop-blur')
  })

  it('gives someone who asked for less transparency a solid frame', () => {
    const reduced = block(css, '@media (prefers-reduced-transparency: reduce)')
    for (const name of ['.glass-rail', '.glass-drawer', '.glass-bar']) {
      expect(reduced).toContain(name)
    }
    expect(reduced).toContain('backdrop-filter: none')
    expect(reduced).toContain('var(--card)')
  })

  it('sizes the touch controls of the narrow layout at 44px', () => {
    // The menu button, and every row of the drawer.
    expect(shell).toMatch(/aria-label="Open menu"[\s\S]{0,220}h-11 w-11/)
    expect(shell.match(/max-md:min-h-11/g)?.length).toBe(3)
  })

  it('writes the prefixed blur before the unprefixed one, so the build keeps both', () => {
    // The production minifier drops whichever of the pair comes first when
    // the prefixed one is last, which leaves Chrome with no blur.
    for (const opening of ['.glass-rail,', '.glass-bar {', '@media (prefers-reduced-transparency: reduce)']) {
      const rule = block(css, opening)
      const prefixed = rule.indexOf('-webkit-backdrop-filter')
      const plain = rule.search(/[^-]backdrop-filter/)
      expect(prefixed).toBeGreaterThan(-1)
      expect(plain).toBeGreaterThan(prefixed)
    }
  })

  it('never drops the focus ring to make the glass cleaner', () => {
    expect(shell).not.toContain('outline-none')
  })
})

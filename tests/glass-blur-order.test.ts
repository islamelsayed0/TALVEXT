import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

/**
 * Every blur is written prefixed first.
 *
 * The production CSS minifier keeps one of a prefixed and unprefixed pair
 * when the prefixed one comes last, and the one it keeps is the prefixed
 * one. Chrome reads only the unprefixed property, so the live site shipped
 * glass with no blur in Chrome while Safari and local development, which
 * does not minify, both looked right. Nothing in typecheck or lint can see
 * this, so the order is held here.
 */
describe('backdrop filter declarations', () => {
  const css = readFileSync('src/app/globals.css', 'utf8')
  const lines = css.split('\n').map((line) => line.trim())

  it('has blurs to check', () => {
    expect(lines.filter((l) => l.startsWith('backdrop-filter:')).length).toBeGreaterThan(0)
  })

  it('never writes the unprefixed blur before its prefixed twin', () => {
    const wrongWay = lines.filter(
      (line, i) =>
        line.startsWith('backdrop-filter:') &&
        (lines[i + 1] ?? '').startsWith('-webkit-backdrop-filter:'),
    )
    expect(wrongWay).toEqual([])
  })

  it('gives every prefixed blur an unprefixed twin right after it', () => {
    const alone = lines.filter(
      (line, i) =>
        line.startsWith('-webkit-backdrop-filter:') &&
        !(lines[i + 1] ?? '').startsWith('backdrop-filter:'),
    )
    expect(alone).toEqual([])
  })
})

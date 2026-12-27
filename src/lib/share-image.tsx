import { ImageResponse } from 'next/og'

import { MARK_PATH } from '@/components/brand/logo-mark'
import { SHARE_IMAGE_SIZE } from '@/lib/meta'

/**
 * The picture a link shows when it is shared (Open Graph and Twitter).
 *
 * One drawing, used by every public route's opengraph-image file with that
 * page's own words, so each page has its own preview and they all read as the
 * same product: the page background, the blue light from the signed in
 * screens, the mark and the name, then the page's line set large.
 *
 * The colors are written out because this runs outside the stylesheet (the
 * image is drawn on the server, where globals.css does not exist). They are
 * the same values as --background, --foreground, --muted-foreground,
 * --accent-gradient and --mark-ring, and tests/design-rules.test.ts holds
 * them to those tokens.
 *
 * Every title drawn here is written in this codebase, never taken from a
 * tenant, so its length is known. A tenant's name does not go in a picture:
 * it would need bounding against any length and any script, and the preview
 * title beside the picture already carries it.
 */
export { SHARE_IMAGE_SIZE }
export const SHARE_IMAGE_TYPE = 'image/png'

export const SHARE_COLORS = {
  background: '#0b0a08',
  foreground: '#f6f4f0',
  muted: '#a7a39c',
  tileFrom: '#4d95ff',
  tileTo: '#2f6fd6',
  mark: '#08111f',
} as const

/** A longer title is set smaller, so the ones written here fit their line. */
export function shareTitleSize(title: string): number {
  if (title.length <= 18) return 104
  if (title.length <= 30) return 84
  return 66
}

export function renderShareImage({
  title,
  line,
}: {
  /** The page's own words, for example "Pricing". */
  title: string
  /** One quiet line under it. */
  line: string
}): ImageResponse {
  const c = SHARE_COLORS
  return new ImageResponse(
    (
      <div
        style={{
          width: '100%',
          height: '100%',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'space-between',
          padding: 72,
          backgroundColor: c.background,
          backgroundImage:
            'radial-gradient(circle at 4% -10%, rgba(61, 139, 255, 0.34), rgba(61, 139, 255, 0) 58%), radial-gradient(circle at 104% 112%, rgba(255, 176, 102, 0.12), rgba(255, 176, 102, 0) 52%)',
          color: c.foreground,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center' }}>
          <div
            style={{
              width: 64,
              height: 64,
              borderRadius: 19,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              backgroundImage: `linear-gradient(150deg, ${c.tileFrom}, ${c.tileTo})`,
            }}
          >
            <svg width="40" height="40" viewBox="0 0 24 24" fill={c.mark}>
              <path d={MARK_PATH} />
            </svg>
          </div>
          <div style={{ marginLeft: 20, fontSize: 40, letterSpacing: -1 }}>
            Talvext
          </div>
        </div>
        <div style={{ display: 'flex', flexDirection: 'column' }}>
          <div
            style={{
              fontSize: shareTitleSize(title),
              lineHeight: 1.04,
              letterSpacing: -3,
              maxWidth: 1000,
            }}
          >
            {title}
          </div>
          <div
            style={{
              marginTop: 26,
              fontSize: 30,
              lineHeight: 1.4,
              color: c.muted,
              maxWidth: 900,
            }}
          >
            {line}
          </div>
        </div>
      </div>
    ),
    SHARE_IMAGE_SIZE,
  )
}

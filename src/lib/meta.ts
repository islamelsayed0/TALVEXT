import type { Metadata } from 'next'

/**
 * What a page says about itself when its link is shared.
 *
 * Next does not copy a page's title into its Open Graph tags, so a page that
 * only sets `title` is shared with no preview title at all. pageMeta sets the
 * tab title, the description and both preview formats from one pair of
 * strings, so they cannot drift.
 *
 * The preview picture: a route with an opengraph-image file in its own
 * folder gets that picture attached by Next and passes nothing here. A page
 * whose picture lives in another folder (the sign in and sign up pages, which
 * sit one catch all segment below theirs) passes `image`, because a page's
 * own Open Graph block replaces the one it would have inherited, picture and
 * all.
 */
export const SITE_NAME = 'Talvext'

export const SHARE_IMAGE_SIZE = { width: 1200, height: 630 } as const

/**
 * The site's own address, for turning a path into a full URL. Vercel sets
 * these itself, so there is nothing to configure. Production answers as the
 * production domain. A preview answers as its own deployment, so its preview
 * tags never point at production (Vercel sets the production domain on
 * previews too, which is why the environment is read first). Local
 * development answers on its port.
 */
export function siteUrl(env: Record<string, string | undefined> = process.env): URL {
  if (env.VERCEL_ENV === 'production' && env.VERCEL_PROJECT_PRODUCTION_URL) {
    return new URL(`https://${env.VERCEL_PROJECT_PRODUCTION_URL}`)
  }
  if (env.VERCEL_URL) return new URL(`https://${env.VERCEL_URL}`)
  return new URL(`http://localhost:${env.PORT || 3000}`)
}

export function pageMeta({
  title,
  description,
  path,
  image,
}: {
  /** The whole tab title, for example "Pricing — Talvext". */
  title: string
  description: string
  /** The page's own path, for example "/pricing". */
  path: string
  /** Only for a page whose picture is not in its own folder. */
  image?: { url: string; alt: string }
}): Metadata {
  const images = image ? [{ ...image, ...SHARE_IMAGE_SIZE, type: 'image/png' }] : undefined
  return {
    title,
    description,
    alternates: { canonical: path },
    openGraph: {
      title,
      description,
      url: path,
      siteName: SITE_NAME,
      type: 'website',
      locale: 'en_US',
      ...(images ? { images } : {}),
    },
    twitter: {
      card: 'summary_large_image',
      title,
      description,
      ...(images ? { images } : {}),
    },
  }
}

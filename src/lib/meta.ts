import type { Metadata } from 'next'

/**
 * What a page says about itself when its link is shared.
 *
 * Next does not copy a page's title into its Open Graph tags, so a page that
 * only sets `title` is shared with no preview title at all. pageMeta sets the
 * tab title, the description and both preview formats from one pair of
 * strings, so they cannot drift. The preview picture is not set here: each
 * public route has its own opengraph-image file, which Next attaches.
 */
export const SITE_NAME = 'Talvext'

/**
 * The site's own address, for turning a preview image path into a full URL.
 * Vercel sets both variables itself, so there is nothing to configure: the
 * production domain on a production deploy, the deployment's own address on a
 * preview. Neither exists in local development.
 */
export function siteUrl(env: Record<string, string | undefined> = process.env): URL {
  const host = env.VERCEL_PROJECT_PRODUCTION_URL || env.VERCEL_URL
  return new URL(host ? `https://${host}` : 'http://localhost:3000')
}

export function pageMeta({
  title,
  description,
  path,
}: {
  /** The whole tab title, for example "Pricing — Talvext". */
  title: string
  description: string
  /** The page's own path, for example "/pricing". */
  path: string
}): Metadata {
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
    },
    twitter: { card: 'summary_large_image', title, description },
  }
}

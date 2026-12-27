/**
 * The landing page's one column, shared by the header, every section and the
 * footer so they hold the same two edges: 1200 wide at most, with a gutter
 * of 32px, 20px on a phone and 16px on the narrowest ones.
 *
 * A plain module, not part of the header, because the header is a client
 * component and the page that also needs this is not.
 */
export const WRAP =
  'mx-auto w-[calc(100%-32px)] min-[360px]:w-[calc(100%-40px)] sm:w-[min(1200px,calc(100%-64px))]'

/** The width at which the header shows its links instead of a Menu button. */
export const WIDE_HEADER_PX = 900

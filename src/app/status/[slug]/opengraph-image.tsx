import { getStatusPage } from '@/lib/db/status-page'
import {
  renderShareImage,
  SHARE_IMAGE_SIZE,
  SHARE_IMAGE_TYPE,
} from '@/lib/share-image'

// The picture a status page shows when its link is shared. Cached like the
// page itself. An unknown or disabled page gets the generic picture, for the
// same reason it gets the generic title: the preview must not confirm whether
// a slug exists.
export const alt = 'Service status'
export const size = SHARE_IMAGE_SIZE
export const contentType = SHARE_IMAGE_TYPE
export const revalidate = 60

export default async function Image({
  params,
}: {
  params: Promise<{ slug: string }>
}) {
  const { slug } = await params
  const page = await getStatusPage(slug)
  return renderShareImage({
    title: page ? `${page.org.name} status` : 'Service status',
    line: page
      ? `Live service status for ${page.org.name}.`
      : 'Live service status.',
  })
}

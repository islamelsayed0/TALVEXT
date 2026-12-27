import {
  renderShareImage,
  SHARE_IMAGE_SIZE,
  SHARE_IMAGE_TYPE,
} from '@/lib/share-image'

// The picture a status page shows when its link is shared. It is the same
// for every organization and reads nothing from the database, on purpose:
// a picture that carried the organization's name would answer for a slug
// whose page answers 404, and would say whether that slug exists. The name
// is in the preview title, which the page sets only once it has decided the
// page is public.
export const alt = 'Service status'
export const size = SHARE_IMAGE_SIZE
export const contentType = SHARE_IMAGE_TYPE

export default function Image() {
  return renderShareImage({
    title: 'Service status',
    line: 'What is up and what is not, checked every few minutes.',
  })
}

import {
  renderShareImage,
  SHARE_IMAGE_SIZE,
  SHARE_IMAGE_TYPE,
} from '@/lib/share-image'

// The picture this page shows when its link is shared.
export const alt = 'Accessibility at Talvext'
export const size = SHARE_IMAGE_SIZE
export const contentType = SHARE_IMAGE_TYPE

export default function Image() {
  return renderShareImage({
    title: 'Accessibility',
    line: 'The standard we work toward, and how to report a barrier.',
  })
}

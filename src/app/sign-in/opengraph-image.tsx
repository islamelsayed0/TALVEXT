import {
  renderShareImage,
  SHARE_IMAGE_SIZE,
  SHARE_IMAGE_TYPE,
} from '@/lib/share-image'

// The picture this page shows when its link is shared.
export const alt = 'Sign in to Talvext'
export const size = SHARE_IMAGE_SIZE
export const contentType = SHARE_IMAGE_TYPE

export default function Image() {
  return renderShareImage({
    title: 'Sign in',
    line: 'Pick up where you left off.',
  })
}

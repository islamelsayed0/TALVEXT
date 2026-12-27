import {
  renderShareImage,
  SHARE_IMAGE_SIZE,
  SHARE_IMAGE_TYPE,
} from '@/lib/share-image'

// The picture this page shows when its link is shared.
export const alt = 'Talvext: your office IT, in plain sentences'
export const size = SHARE_IMAGE_SIZE
export const contentType = SHARE_IMAGE_TYPE

export default function Image() {
  return renderShareImage({
    // The page's headline without its first two words: the whole of it is
    // three letters too long for the picture's one title line at any size
    // src/lib/share-image.tsx sets (tests/design-rules.test.ts measures it).
    title: 'IT, in plain sentences',
    line: 'Systems, requests and answers for small offices, schools and nonprofits.',
  })
}

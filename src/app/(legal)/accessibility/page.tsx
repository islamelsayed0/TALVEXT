import { documentBlocks } from '@/lib/legal/documents'
import { pageMeta } from '@/lib/meta'

import { ACCESSIBILITY } from '../_content/accessibility'
import { DocumentPage } from '../ui'

export const metadata = pageMeta({
  title: `${ACCESSIBILITY.title} — Talvext`,
  description: ACCESSIBILITY.description,
  path: '/accessibility',
})

export default function AccessibilityPage() {
  return (
    <DocumentPage
      title={ACCESSIBILITY.title}
      effective={ACCESSIBILITY.effective}
      blocks={documentBlocks(ACCESSIBILITY)}
    />
  )
}

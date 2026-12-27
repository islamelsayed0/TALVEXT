import { documentBlocks } from '@/lib/legal/documents'
import { pageMeta } from '@/lib/meta'

import { PRIVACY } from '../_content/privacy'
import { DocumentPage } from '../ui'

export const metadata = pageMeta({
  title: `${PRIVACY.title} — Talvext`,
  description: PRIVACY.description,
  path: '/privacy',
})

export default function PrivacyPage() {
  return (
    <DocumentPage
      title={PRIVACY.title}
      effective={PRIVACY.effective}
      blocks={documentBlocks(PRIVACY)}
    />
  )
}

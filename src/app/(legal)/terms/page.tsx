import { documentBlocks } from '@/lib/legal/documents'
import { pageMeta } from '@/lib/meta'

import { TERMS } from '../_content/terms'
import { DocumentPage } from '../ui'

export const metadata = pageMeta({
  title: `${TERMS.title} — Talvext`,
  description: TERMS.description,
  path: '/terms',
})

export default function TermsPage() {
  return (
    <DocumentPage
      title={TERMS.title}
      effective={TERMS.effective}
      blocks={documentBlocks(TERMS)}
    />
  )
}

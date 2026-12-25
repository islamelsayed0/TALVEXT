import { requireAdmin } from '@/lib/auth/org-viewer'
import { createMonitorAction } from '../actions'
import { MonitorFormScreen } from '../screens'

export const metadata = { title: 'Add monitor — Talvext' }

/**
 * Add a monitor. On a failed submit the server action redirects back here
 * with the message and the entered values in the query string, so the form
 * renders again filled in without any client code.
 */
export default async function NewMonitorPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  await requireAdmin()

  const sp = await searchParams
  const asString = (v: string | string[] | undefined) =>
    typeof v === 'string' ? v : ''

  return (
    <MonitorFormScreen
      title="Add a monitor"
      subtitle="Tell Talvext what to watch. Checks start on the next sweep."
      action={createMonitorAction}
      submitLabel="Add monitor"
      cancelHref="/dashboard/monitors"
      error={asString(sp.error) || undefined}
      defaults={{
        name: asString(sp.name),
        url: asString(sp.url),
        intervalSeconds: Number(asString(sp.interval)) || 300,
      }}
    />
  )
}

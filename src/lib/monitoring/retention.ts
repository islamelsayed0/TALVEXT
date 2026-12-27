/**
 * How long a raw monitor check is kept before the sweep removes it. Daily
 * totals in monitor_daily_rollups outlive it.
 *
 * Its own module because two things read it: the sweep that does the
 * removing (a route file may export only its handlers and config, so the
 * number cannot be exported from there), and tests/legal-pages.test.ts,
 * which fails when the privacy policy states a different number of days.
 */
export const RETENTION_DAYS = 30

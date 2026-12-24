'use client'

import { useEffect, useRef } from 'react'

/**
 * The moving background behind the redesigned screens (Today, the staff
 * home): the landing page's cable video, pinned inside the dashboard's
 * content column.
 *
 * It is pinned with a zero height sticky box rather than position fixed,
 * because the dashboard scrolls its content column, not the window, and a
 * fixed layer would also cover the sidebar. The video is a full column tall
 * and stays put while the page scrolls over it.
 *
 * Wide screens only, by the owner's call: on a phone the cables crowd the
 * headline and the page reads better on the plain dark ground. Nothing is
 * fetched there either: the video does not preload, and playback (which is
 * what triggers the download) starts only from here, only on a wide screen
 * with motion allowed. Otherwise the poster simply stays. Muted three ways,
 * as on the landing page. Decorative, so hidden from assistive technology.
 */
export function CableBackdrop() {
  const ref = useRef<HTMLVideoElement>(null)

  useEffect(() => {
    const v = ref.current
    if (!v) return
    v.muted = true
    v.volume = 0
    const calm = window.matchMedia('(prefers-reduced-motion: reduce)')
    // The same width at which the layer is shown (Tailwind's md).
    const wide = window.matchMedia('(min-width: 768px)')
    const sync = () => {
      if (calm.matches || !wide.matches) v.pause()
      // Browsers may defer playback; ignore a blocked play.
      else v.play().catch(() => {})
    }
    sync()
    calm.addEventListener('change', sync)
    wide.addEventListener('change', sync)
    return () => {
      calm.removeEventListener('change', sync)
      wide.removeEventListener('change', sync)
    }
  }, [])

  return (
    <div
      aria-hidden
      className="pointer-events-none sticky top-0 -z-10 hidden h-0 md:block"
    >
      <div className="absolute inset-x-0 top-0 h-dvh overflow-hidden">
        <video
          ref={ref}
          className="h-full w-full object-cover"
          poster="/landing/hero-poster.jpg"
          muted
          loop
          playsInline
          preload="none"
        >
          <source src="/landing/hero.mp4" type="video/mp4" />
        </video>
        <div className="today-veil absolute inset-0" />
      </div>
    </div>
  )
}

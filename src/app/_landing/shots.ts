/**
 * The landing page pictures: every file in public/landing/ that the page
 * shows, with its size, and what each screen said when its picture was
 * taken.
 *
 * WRITTEN BY THE CAPTURE SCRIPT, not by hand. The pictures are the real
 * screen components rendered with the sample data for Northwind Legal, a
 * made up office (the app cannot be run signed in from a clone). The same
 * run that takes a picture reads the heading and the opening sentence off
 * the screen and writes them here, so tests/landing-copy.test.ts can hold
 * the large sentences in copy.ts to what the pictures really show.
 *
 * Three cuts of each screen, because a phone, a tablet and a wide screen
 * each get the layout the app draws at that width: phone is the 390 wide
 * layout, tablet the 704 wide one, desktop the 1200 wide one. Each cut has
 * a file at its own size and one at twice that for sharp screens.
 */

export type ShotCut = {
  /** The size the picture is drawn at, in CSS pixels. */
  width: number
  height: number
  /** The same cut at one and two device pixels per CSS pixel. */
  files: readonly { src: string; w: number }[]
}

export type Shot = {
  /** What the screen itself said when the picture was taken. */
  screen: { heading: string; sentence: string }
  phone: ShotCut
  tablet: ShotCut
  desktop: ShotCut
}

export const SHOTS = {
  dashboard: {
    screen: {
      heading: 'Good afternoon, Dana',
      sentence:
        'Two systems are down and two requests are waiting. Two more came back on their own today. Checked 2 minutes ago.',
    },
    phone: {
      width: 390,
      height: 720,
      files: [
        { src: '/landing/screen-dashboard-phone-390.webp', w: 390 },
        { src: '/landing/screen-dashboard-phone-780.webp', w: 780 },
      ],
    },
    tablet: {
      width: 704,
      height: 800,
      files: [
        { src: '/landing/screen-dashboard-tablet-704.webp', w: 704 },
        { src: '/landing/screen-dashboard-tablet-1408.webp', w: 1408 },
      ],
    },
    desktop: {
      width: 1200,
      height: 800,
      files: [
        { src: '/landing/screen-dashboard-desktop-1200.webp', w: 1200 },
        { src: '/landing/screen-dashboard-desktop-2400.webp', w: 2400 },
      ],
    },
  },
  systems: {
    screen: {
      heading: 'Systems',
      sentence:
        '2 of 9 systems are down. 1 has not been checked yet. 1 is paused.',
    },
    phone: {
      width: 390,
      height: 526,
      files: [
        { src: '/landing/screen-systems-phone-390.webp', w: 390 },
        { src: '/landing/screen-systems-phone-780.webp', w: 780 },
      ],
    },
    tablet: {
      width: 704,
      height: 569,
      files: [
        { src: '/landing/screen-systems-tablet-704.webp', w: 704 },
        { src: '/landing/screen-systems-tablet-1408.webp', w: 1408 },
      ],
    },
    desktop: {
      width: 936,
      height: 559,
      files: [
        { src: '/landing/screen-systems-desktop-936.webp', w: 936 },
        { src: '/landing/screen-systems-desktop-1872.webp', w: 1872 },
      ],
    },
  },
  outages: {
    screen: {
      heading: 'Outages',
      sentence:
        '2 outages are open. 3 were fixed this week.',
    },
    phone: {
      width: 390,
      height: 718,
      files: [
        { src: '/landing/screen-outages-phone-390.webp', w: 390 },
        { src: '/landing/screen-outages-phone-780.webp', w: 780 },
      ],
    },
    tablet: {
      width: 704,
      height: 619,
      files: [
        { src: '/landing/screen-outages-tablet-704.webp', w: 704 },
        { src: '/landing/screen-outages-tablet-1408.webp', w: 1408 },
      ],
    },
    desktop: {
      width: 936,
      height: 437,
      files: [
        { src: '/landing/screen-outages-desktop-936.webp', w: 936 },
        { src: '/landing/screen-outages-desktop-1872.webp', w: 1872 },
      ],
    },
  },
  support: {
    screen: {
      heading: 'What do you need help with?',
      sentence:
        'Say it in your own words. For example: The printer at the front desk will not print.',
    },
    phone: {
      width: 390,
      height: 486,
      files: [
        { src: '/landing/screen-support-phone-390.webp', w: 390 },
        { src: '/landing/screen-support-phone-780.webp', w: 780 },
      ],
    },
    tablet: {
      width: 704,
      height: 395,
      files: [
        { src: '/landing/screen-support-tablet-704.webp', w: 704 },
        { src: '/landing/screen-support-tablet-1408.webp', w: 1408 },
      ],
    },
    desktop: {
      width: 936,
      height: 407,
      files: [
        { src: '/landing/screen-support-desktop-936.webp', w: 936 },
        { src: '/landing/screen-support-desktop-1872.webp', w: 1872 },
      ],
    },
  },
  tickets: {
    screen: {
      heading: 'Tickets',
      sentence:
        '2 tickets are open and 3 are in progress. 2 have nobody yet. 1 was resolved today.',
    },
    phone: {
      width: 390,
      height: 613,
      files: [
        { src: '/landing/screen-tickets-phone-390.webp', w: 390 },
        { src: '/landing/screen-tickets-phone-780.webp', w: 780 },
      ],
    },
    tablet: {
      width: 704,
      height: 628,
      files: [
        { src: '/landing/screen-tickets-tablet-704.webp', w: 704 },
        { src: '/landing/screen-tickets-tablet-1408.webp', w: 1408 },
      ],
    },
    desktop: {
      width: 936,
      height: 485,
      files: [
        { src: '/landing/screen-tickets-desktop-936.webp', w: 936 },
        { src: '/landing/screen-tickets-desktop-1872.webp', w: 1872 },
      ],
    },
  },
  documents: {
    screen: {
      heading: 'Documents',
      sentence:
        'Staff can read the published ones, and the assistant answers from them when it is set up. 2 of 9 are drafts.',
    },
    phone: {
      width: 390,
      height: 578,
      files: [
        { src: '/landing/screen-documents-phone-390.webp', w: 390 },
        { src: '/landing/screen-documents-phone-780.webp', w: 780 },
      ],
    },
    tablet: {
      width: 704,
      height: 687,
      files: [
        { src: '/landing/screen-documents-tablet-704.webp', w: 704 },
        { src: '/landing/screen-documents-tablet-1408.webp', w: 1408 },
      ],
    },
    desktop: {
      width: 936,
      height: 511,
      files: [
        { src: '/landing/screen-documents-desktop-936.webp', w: 936 },
        { src: '/landing/screen-documents-desktop-1872.webp', w: 1872 },
      ],
    },
  },
  costs: {
    screen: {
      heading: '$412 this month',
      sentence:
        'That is $31.50 more than at this point in November. That is 68% of your $600 budget.',
    },
    phone: {
      width: 390,
      height: 398,
      files: [
        { src: '/landing/screen-costs-phone-390.webp', w: 390 },
        { src: '/landing/screen-costs-phone-780.webp', w: 780 },
      ],
    },
    tablet: {
      width: 704,
      height: 400,
      files: [
        { src: '/landing/screen-costs-tablet-704.webp', w: 704 },
        { src: '/landing/screen-costs-tablet-1408.webp', w: 1408 },
      ],
    },
    desktop: {
      width: 936,
      height: 450,
      files: [
        { src: '/landing/screen-costs-desktop-936.webp', w: 936 },
        { src: '/landing/screen-costs-desktop-1872.webp', w: 1872 },
      ],
    },
  },
} as const satisfies Record<string, Shot>

export type ShotId = keyof typeof SHOTS

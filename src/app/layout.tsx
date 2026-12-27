import { ClerkProvider } from "@clerk/nextjs";
import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";

import { SkipLink } from "@/components/skip-link";
import { generalSans } from "@/lib/fonts/general-sans";
import { SITE_NAME, siteUrl } from "@/lib/meta";
import { clerkAppearance } from "@/lib/theme/clerk-appearance";
import { clerkLocalization } from "@/lib/theme/clerk-localization";

import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

// Every route inherits these. A public page sets its own title, description
// and preview text through pageMeta, and its own preview picture through an
// opengraph-image file beside it; the picture at the root is the fallback.
// metadataBase is what turns those picture paths into full addresses.
const DESCRIPTION =
  "All in one IT operations platform: monitoring, incidents, ticketing, and AI support.";

export const metadata: Metadata = {
  metadataBase: siteUrl(),
  title: "Talvext",
  description: DESCRIPTION,
  openGraph: {
    title: "Talvext",
    description: DESCRIPTION,
    siteName: SITE_NAME,
    type: "website",
    locale: "en_US",
  },
  twitter: { card: "summary_large_image", title: "Talvext", description: DESCRIPTION },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  // The sign in and sign up URLs come from NEXT_PUBLIC_CLERK_SIGN_IN_URL and
  // NEXT_PUBLIC_CLERK_SIGN_UP_URL, so the proxy redirect and these client
  // widgets agree on one source of truth. Setting them here as well would let
  // the two drift apart.
  //
  // The product is dark only, so data-theme="dark" is set statically here; no
  // pre paint script and no hydration mismatch to suppress.
  return (
    <ClerkProvider
      afterSignOutUrl="/"
      appearance={clerkAppearance}
      localization={clerkLocalization}
    >
      <html
        lang="en"
        data-theme="dark"
        className={`${geistSans.variable} ${geistMono.variable} ${generalSans.variable} h-full antialiased`}
      >
        <body className="flex min-h-full flex-col bg-background font-sans text-foreground">
          {/* First focusable element in the document, on every route. */}
          <SkipLink />
          {children}
        </body>
      </html>
    </ClerkProvider>
  );
}

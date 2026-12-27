import { SignIn } from "@clerk/nextjs";

import {
  AuthFormSkeleton,
  AuthShell,
  AuthSlot,
} from "@/components/auth-shell";
import { LegalNotice } from "@/components/legal-notice";
import { pageMeta } from "@/lib/meta";
import { AUTH_COPY } from "@/lib/theme/clerk-localization";

export const metadata = pageMeta({
  title: "Sign in — Talvext",
  description: "Sign in to Talvext and pick up where you left off.",
  path: "/sign-in",
  // The picture sits one folder up from this catch all page.
  image: { url: "/sign-in/opengraph-image", alt: "Sign in to Talvext" },
});

/** The height of the widget's first screen, measured on the built page. */
const SLOT_HEIGHT = 444;

// Optional catch all segment so Clerk can own its own sub routes here, for
// example the factor and verification steps in the Google flow.
//
// The widget mounts on the client, so its place is held by an AuthSlot and
// filled until then by a placeholder that carries the same heading. The
// visual language of the widget itself lives in the shared Clerk appearance
// and the .cl-* rules in globals.css.
export default function SignInPage() {
  return (
    <AuthShell footer={<LegalNotice />}>
      <AuthSlot minHeight={SLOT_HEIGHT}>
        <SignIn fallback={<AuthFormSkeleton {...AUTH_COPY.signIn} />} />
      </AuthSlot>
    </AuthShell>
  );
}

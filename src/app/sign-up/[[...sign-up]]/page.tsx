import { SignUp } from "@clerk/nextjs";

import {
  AuthFormSkeleton,
  AuthShell,
  AuthSlot,
} from "@/components/auth-shell";
import { LegalNotice } from "@/components/legal-notice";
import { pageMeta } from "@/lib/meta";
import { AUTH_COPY } from "@/lib/theme/clerk-localization";

export const metadata = pageMeta({
  title: "Create your account — Talvext",
  description: "Create a Talvext account. Free while in early access.",
  path: "/sign-up",
  // The picture sits one folder up from this catch all page.
  image: { url: "/sign-up/opengraph-image", alt: "Create your Talvext account" },
});

/** The height of the widget's first screen, measured on the built page. */
const SLOT_HEIGHT = 560;

// The same shell and the same held place as sign in; see that page.
export default function SignUpPage() {
  return (
    <AuthShell footer={<LegalNotice />}>
      <AuthSlot minHeight={SLOT_HEIGHT}>
        <SignUp fallback={<AuthFormSkeleton {...AUTH_COPY.signUp} fields={2} />} />
      </AuthSlot>
    </AuthShell>
  );
}

import { getSessionUser } from "@/lib/auth";
import { SERVICES } from "@/lib/services";
import { Button } from "./Button";
import { EmptyState } from "./EmptyState";
import { SignedOutFrame } from "./Frames";

type Copy = { title: string; body: string };

export const PAGE_NOT_FOUND: Copy = { title: "Page not found", body: "Check the address and try again." };

/** What a page that isn't there says. On its own inside AppFrame. */
export function UnavailableMessage({ title, body }: Copy) {
  return <EmptyState connected={SERVICES} level={1} title={title} body={body} action={<Button label="Go to home page" variant="primary" href="/" />} />;
}

/** The same as a whole page. Log in is left out for people who are signed in. */
export async function Unavailable(copy: Copy) {
  return (
    <SignedOutFrame link={(await getSessionUser()) ? null : undefined}>
      <UnavailableMessage {...copy} />
    </SignedOutFrame>
  );
}

"use client";

import { useState } from "react";
import { deleteAccountAction } from "@/app/actions";
import { Button } from "../Button";
import { Dialog } from "../Dialog";
import { SubmitButton } from "../SubmitButton";

/** The Delete account button and its confirmation. */
export function DeleteAccount() {
  const [isAsking, setIsAsking] = useState(false);
  return (
    <>
      <Button label="Delete account" variant="destructive-outline" onClick={() => setIsAsking(true)} />
      <Dialog
        isOpen={isAsking}
        onClose={() => setIsAsking(false)}
        title="Delete your sinc account?"
        body="This deletes your account, sign-ins, playlist details, share links and sync history from sinc, and can't be undone. Your playlists on Spotify and Apple Music stay as they are."
        actions={
          <>
            <Button label="Cancel" variant="secondary" size="phone-full" onClick={() => setIsAsking(false)} />
            <form className="contents" action={deleteAccountAction}>
              <SubmitButton label="Delete account" busyLabel="Deleting account" variant="destructive" size="phone-full" />
            </form>
          </>
        }
      />
    </>
  );
}

"use client";

import { unfollowAction } from "@/app/actions";
import { Button } from "../Button";
import { Dialog } from "../Dialog";
import { SubmitButton } from "../SubmitButton";

export function UnfollowDialog({ isOpen, onClose, playlist }: { isOpen: boolean; onClose: () => void; playlist: { id: string; name: string } }) {
  return (
    <Dialog
      isOpen={isOpen}
      onClose={onClose}
      title={`Unfollow ${playlist.name}?`}
      body="New songs from the owner will no longer be added. You keep your copy of the playlist."
      actions={
        <>
          <Button label="Cancel" variant="secondary" size="phone-full" onClick={onClose} />
          <form
            action={async (form) => {
              await unfollowAction(form);
              onClose();
            }}
          >
            <input type="hidden" name="canonicalPlaylistId" value={playlist.id} />
            <SubmitButton label="Unfollow" busyLabel="Unfollowing" variant="destructive" size="phone-full" />
          </form>
        </>
      }
    />
  );
}

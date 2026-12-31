import { Unavailable } from "@/components/sinc/Unavailable";

export default function SharedPlaylistNotFound() {
  return (
    <Unavailable
      title="This playlist isn't shared"
      body="The link is incorrect or the owner has stopped sharing. Ask the owner for a new link."
    />
  );
}

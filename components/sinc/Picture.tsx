"use client";

import { useState, type ReactNode } from "react";

/** A playlist's picture from Spotify. `art` stands in when it has none, or the picture can't load. */
export function Picture({ picture, art, className }: { picture: string | null; art: ReactNode; className: string }) {
  const [failed, setFailed] = useState<string | null>(null);
  if (!picture || picture === failed) return art;
  return (
    <img
      src={picture}
      alt=""
      referrerPolicy="no-referrer"
      className={className}
      onError={() => setFailed(picture)}
      // A picture that failed before the page's scripts started sends no error event to hear.
      ref={(img) => {
        if (img?.complete && img.naturalWidth === 0) setFailed(picture);
      }}
    />
  );
}

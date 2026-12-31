import { expect, it } from "vitest";
import { connectFailure } from "@/lib/connect";

it("names the button that's on the screen", () => {
  expect(connectFailure("apple_no_response")?.body).toBe("Apple Music didn't respond. Wait a few minutes, then select Connect to try again.");
  expect(connectFailure("apple_no_response", ["apple"])?.body).toBe(
    "Apple Music didn't respond. Wait a few minutes, then select Reconnect to try again."
  );
  expect(connectFailure("oauth_state", ["apple"])?.body).toBe("The Spotify sign-in timed out. Select Connect to try again.");
});

it("shows nothing for a code it doesn't know", () => {
  expect(connectFailure("made up")).toBeNull();
});

import { expect, it } from "vitest";
import { connectFailure } from "@/lib/connect";

it("names the button that's on the screen", () => {
  expect(connectFailure("apple_no_response")?.body).toBe("Apple Music didn't respond. Select Connect to try again in a few minutes.");
  expect(connectFailure("apple_no_response", ["apple"])?.body).toBe(
    "Apple Music didn't respond. Select Reconnect to try again in a few minutes."
  );
  expect(connectFailure("oauth_state", ["apple"])?.body).toBe("The Spotify sign-in timed out. Select Connect to try again.");
});

it("shows nothing for a code it doesn't know", () => {
  expect(connectFailure("made up")).toBeNull();
});

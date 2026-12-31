import { describe, expect, it } from "vitest";
import { returnPath, withError } from "@/lib/return-path";
import { signInFailure } from "@/lib/sign-in-errors";

describe("signInFailure", () => {
  it("gives the reason and names the button on the page", () => {
    expect(signInFailure("oauth_state", ["apple"])).toEqual({
      title: "Couldn't connect Spotify",
      body: "The Spotify sign-in timed out. Select Connect to try again.",
    });
    expect(signInFailure("apple_failed", ["apple"])).toEqual({
      title: "Couldn't connect Apple Music",
      body: "Apple Music didn't respond. Select Reconnect to try again in a few minutes.",
    });
    expect(signInFailure("spotify_unavailable", [])?.body).toBe(
      "Connecting Spotify isn't available at the moment. Try again later."
    );
  });

  it.each([undefined, "", "made up", "constructor"])("shows nothing for %j", (error) => {
    expect(signInFailure(error, [])).toBeNull();
  });
});

describe("withError", () => {
  it("keeps the page's own query and replaces an earlier error", () => {
    expect(withError("/settings/connections", "oauth_state")).toBe("/settings/connections?error=oauth_state");
    expect(withError("/connect?next=%2Fshared%2Fa&error=old", "apple_failed")).toBe("/connect?next=%2Fshared%2Fa&error=apple_failed");
  });

  it("can't lead to another site", () => {
    for (const path of ["//example.com", "/\\example.com", "https://example.com", "/a\n/b"]) expect(returnPath(path)).toBeNull();
  });
});

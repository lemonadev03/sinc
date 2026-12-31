import { expect, it } from "vitest";
import { explainSelection, oneWay, type AvailablePlaylist } from "@/lib/playlists/add";
import { getAvailablePlaylists } from "@/lib/playlists/available";
import { copyFailure, requestFailure } from "@/lib/playlists/service-failure";
import { ServiceError } from "@/lib/providers/http";
import { ProviderRateLimitError } from "@/lib/providers/types";
import { refreshProviderPlaylists } from "@/lib/sync/groups";
import { FakeAdapter, makeTestDb, seedCanonicalGroup, seedConnection, seedProviderPlaylist, seedUser } from "./helpers";

const both = ["spotify", "apple"] as const;
const playlist = (over: Partial<AvailablePlaylist> = {}): AvailablePlaylist => ({
  id: "1", provider: "spotify", name: "Videoke Night", songs: 48, editable: true, ...over,
});
const apple = (over: Partial<AvailablePlaylist> = {}) => playlist({ id: "2", provider: "apple", name: "Videoke", ...over });

it("explains what adding the selected playlists does", () => {
  expect(explainSelection([playlist()], both)).toEqual({
    text: "Videoke Night will be copied to Apple Music, and new songs added on either service will be added to the other. sinc never deletes songs.",
    canAdd: true,
  });
  expect(explainSelection([playlist(), apple()], both).text).toBe(
    "Videoke Night on Spotify and Videoke on Apple Music will be synced with each other. sinc never deletes songs."
  );
  expect(explainSelection([], both).canAdd).toBe(false);
  expect(explainSelection([], ["spotify"])).toEqual({ text: "Connect Apple Music to add a playlist.", canAdd: false });
  expect(explainSelection([playlist()], ["apple"], ["spotify"])).toEqual({ text: "Reconnect Spotify to add a playlist.", canAdd: false });
  expect(explainSelection([], [], ["spotify"]).text).toBe("Connect Spotify and Apple Music to add a playlist.");
});

it("never promises songs to a playlist that can't be changed", () => {
  const locked = playlist({ editable: false });
  expect(oneWay(locked)).toBe("Spotify to Apple Music only");
  expect(oneWay(apple({ editable: false }))).toBe("Apple Music to Spotify only");
  expect(explainSelection([locked], both).text).not.toContain("either service");
  expect(explainSelection([locked, apple()], both)).toMatchObject({ canAdd: true, text: expect.stringContaining("added to Videoke on Apple Music") });
  expect(explainSelection([playlist(), apple({ editable: false })], both).text).toContain("added to Videoke Night on Spotify");
  expect(explainSelection([locked, apple({ editable: false })], both).canAdd).toBe(false);
});

it("says a copy wasn't created only when that's certain", () => {
  expect(copyFailure(new ServiceError("spotify", "token", 0, "network_error"), "spotify", "Videoke")).toBe(
    "Spotify didn't respond, so the copy wasn't created. Try again in a few minutes."
  );
  expect(copyFailure(new ProviderRateLimitError("apple", 1000), "apple", "Videoke")).toBe(
    "Apple Music is limiting requests from sinc, so the copy wasn't created. Try again in a few minutes."
  );
  expect(copyFailure(new ServiceError("apple", "token", 401, "reconnect"), "apple", "Videoke")).toContain("Reconnect in Settings");
  expect(copyFailure(new ServiceError("apple", "POST", 0, "network_error"), "apple", "Videoke")).toContain("couldn't confirm");
  expect(requestFailure([new Error("internal detail")])).toBe("Something went wrong. Try again in a few minutes.");
});

it("lists playlists that aren't synced in the service's order, without unknown counts", async () => {
  const db = await makeTestDb();
  const user = await seedUser(db);
  const other = await seedUser(db, "other@test.dev");
  const connection = await seedConnection(db, user, "apple");
  const synced = await seedProviderPlaylist(db, user, connection, "apple", "Synced");
  await seedCanonicalGroup(db, user, [synced]);
  await seedProviderPlaylist(db, other, await seedConnection(db, other, "apple"), "apple", "Someone else's");
  const service = new FakeAdapter("apple");
  for (const name of ["Zebra", "Mango", "Apple"]) service.addPlaylist(name, name, []);
  await refreshProviderPlaylists(user, "apple", service);
  const listed = await getAvailablePlaylists(user);
  expect(listed.map((p) => p.name)).toEqual(["Zebra", "Mango", "Apple"]);
  expect(listed.every((p) => p.songs === null)).toBe(true);
});

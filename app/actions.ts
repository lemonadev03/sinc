"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { after } from "next/server";
import { and, eq } from "drizzle-orm";
import { getDb } from "@/db";
import { canonicalPlaylists, musicConnections, playlistLinks, providerPlaylists } from "@/db/schema";
import { deleteUser, requireUser, signIn, signUp, destroySession } from "@/lib/auth";
import { getAdaptersForUser } from "@/lib/providers";
import {
  createMirrorForCanonical,
  createSyncGroup,
  createSyncGroupWithMirror,
  disconnectProvider,
  refreshProviderPlaylists,
  startSync,
  unconfirmed,
  type CreateGroupOptions,
} from "@/lib/sync/groups";
import { returnPath } from "@/lib/return-path";
import { log } from "@/lib/log";
import { getConnections, getPlaylists } from "@/lib/playlists/data";
import { failureReason } from "@/lib/playlists/failure";
import type { Provider } from "@/lib/providers/types";
import { SERVICES, serviceName } from "@/lib/services";
import { summarizeError, wasNotProcessed } from "@/lib/sync/engine";

export type ActionState = { error?: string; ok?: boolean; message?: string };
export type AuthState = { error?: string; fieldErrors?: { email?: string; password?: string } };

/** The response goes out once the sync has started. The server keeps running until it's done. */
const inBackground: CreateGroupOptions = { inBackground: (finished) => after(() => finished) };

export async function signupAction(_prev: AuthState, formData: FormData): Promise<AuthState> {
  const email = String(formData.get("email") ?? "");
  const password = String(formData.get("password") ?? "");
  const result = await signUp(email, password);
  if (!result.ok) return { fieldErrors: result.errors };
  const next = returnPath(formData.get("next"));
  redirect(next ? `/connect?next=${encodeURIComponent(next)}` : "/connect");
}

export async function loginAction(_prev: AuthState, formData: FormData): Promise<AuthState> {
  const email = String(formData.get("email") ?? "");
  const password = String(formData.get("password") ?? "");
  const result = await signIn(email, password);
  if (!result.ok) return { error: result.error };
  redirect(returnPath(formData.get("next")) ?? "/dashboard");
}

export async function logoutAction(): Promise<void> {
  await destroySession();
  redirect("/");
}

export async function refreshPlaylistsAction(): Promise<void> {
  const user = await requireUser();
  const adapters = await getAdaptersForUser(user.id);
  for (const [provider, adapter] of Object.entries(adapters)) {
    if (adapter) await refreshProviderPlaylists(user.id, provider as "spotify" | "apple", adapter);
  }
  revalidatePath("/playlists");
  revalidatePath("/onboarding");
}

export async function createGroupAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const user = await requireUser();
  const mode = String(formData.get("mode") ?? "pair");
  const rowIds = String(formData.get("rowIds") ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

  let result;
  if (mode === "mirror") {
    result = await createSyncGroupWithMirror(user.id, rowIds[0], inBackground);
  } else {
    result = await createSyncGroup(user.id, { providerPlaylistRowIds: rowIds }, undefined, inBackground);
  }
  if (!result.ok) return { error: result.error };
  revalidatePath("/dashboard");
  revalidatePath("/playlists");
  redirect(`/playlists/${result.canonicalPlaylistId}`);
}

export async function syncNowAction(formData: FormData): Promise<void> {
  const user = await requireUser();
  const id = String(formData.get("canonicalPlaylistId") ?? "");
  // user-scoped: only sync own canonical playlists
  const owned = (
    await (await getDb())
      .select({ id: canonicalPlaylists.id })
      .from(canonicalPlaylists)
      .where(and(eq(canonicalPlaylists.id, id), eq(canonicalPlaylists.userId, user.id)))
      .limit(1)
  )[0];
  if (!owned) return;
  const adapters = await getAdaptersForUser(user.id);
  const { finished } = await startSync(user.id, id, "manual", adapters);
  after(() => finished);
  revalidatePath(`/playlists/${id}`);
  revalidatePath("/dashboard");
}

export async function toggleSyncAction(formData: FormData): Promise<void> {
  const user = await requireUser();
  const id = String(formData.get("canonicalPlaylistId") ?? "");
  const enabled = String(formData.get("enabled") ?? "") === "true";
  await (await getDb())
    .update(canonicalPlaylists)
    .set({ syncEnabled: enabled })
    .where(and(eq(canonicalPlaylists.id, id), eq(canonicalPlaylists.userId, user.id)));
  revalidatePath(`/playlists/${id}`);
  revalidatePath("/dashboard");
}

export async function disconnectProviderAction(formData: FormData): Promise<void> {
  const user = await requireUser();
  const provider = String(formData.get("provider") ?? "");
  if (provider !== "spotify" && provider !== "apple") return;
  const db = await getDb();
  await disconnectProvider(db, user.id, provider);
  revalidatePath("/settings/connections");
  revalidatePath("/dashboard");
}

export async function deleteAccountAction(): Promise<void> {
  const user = await requireUser();
  // cascades: sessions, connections (tokens), playlists, links, canonical data, runs
  await deleteUser(user.id);
  redirect("/");
}

// --- sharing ---

import {
  createOrGetShare,
  revokeShare,
  importShared,
  detachFollow,
  suggestTrack,
  acceptSuggestion,
  dismissSuggestion,
} from "@/lib/sharing";

export async function shareAction(formData: FormData): Promise<void> {
  const user = await requireUser();
  const canonicalPlaylistId = String(formData.get("canonicalPlaylistId") ?? "");
  const revoke = String(formData.get("revoke") ?? "") === "true";
  if (revoke) {
    await revokeShare(user.id, canonicalPlaylistId);
  } else {
    await createOrGetShare(user.id, canonicalPlaylistId);
  }
  revalidatePath(`/playlists/${canonicalPlaylistId}`);
}

/** A link that stopped working in the meantime leads back to its page, which says so. */
export async function importSharedAction(formData: FormData): Promise<void> {
  const user = await requireUser();
  const slug = String(formData.get("slug") ?? "");
  const follow = String(formData.get("follow") ?? "") === "true";
  const result = await importShared(user.id, slug, { follow });
  if (!result.ok) redirect(`/shared/${encodeURIComponent(slug)}`);
  revalidatePath("/dashboard");
  revalidatePath("/playlists");
  redirect(`/playlists/${result.canonicalPlaylistId}`);
}

export async function unfollowAction(formData: FormData): Promise<void> {
  const user = await requireUser();
  const canonicalPlaylistId = String(formData.get("canonicalPlaylistId") ?? "");
  await detachFollow(user.id, canonicalPlaylistId);
  revalidatePath(`/playlists/${canonicalPlaylistId}`);
}

export async function suggestTrackAction(
  canonicalPlaylistId: string,
  song: { title: string; artist: string; provider: string }
): Promise<{ ok: boolean }> {
  const user = await requireUser();
  const { ok } = await suggestTrack(user.id, canonicalPlaylistId, {
    title: String(song.title),
    artist: String(song.artist),
    provider: String(song.provider),
    isrc: null,
    durationMs: null,
    providerTrackId: null,
  });
  return { ok };
}

export async function suggestionDecisionAction(formData: FormData): Promise<void> {
  const user = await requireUser();
  const suggestionId = String(formData.get("suggestionId") ?? "");
  const canonicalPlaylistId = String(formData.get("canonicalPlaylistId") ?? "");
  const decision = String(formData.get("decision") ?? "");
  if (decision === "accept") await acceptSuggestion(user.id, suggestionId);
  else if (decision === "dismiss") await dismissSuggestion(user.id, suggestionId);
  revalidatePath(`/playlists/${canonicalPlaylistId}`);
}

/** Creates a copy on each connected service the playlist isn't on, then runs one sync that fills them. */
export async function createCopiesAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const user = await requireUser();
  const id = String(formData.get("canonicalPlaylistId") ?? "");
  const connections = await getConnections(user.id);
  const playlist = (await getPlaylists(user.id, connections, new Date())).find((p) => p.id === id);
  if (!playlist) return {};

  let created = false;
  let error: string | undefined;
  for (const service of SERVICES) {
    const usable = connections.some((c) => c.provider === service && !c.needsReconnect);
    if (!usable || playlist.links.some((link) => link.provider === service)) continue;
    try {
      const result = await createMirrorForCanonical(user.id, id, service, { withoutSync: true });
      if (result.ok) created = true;
      else if (result === unconfirmed) error ??= unconfirmedCopy(service);
    } catch (err) {
      log.error("copy failed", { canonicalPlaylistId: id, service, err: summarizeError(err) });
      const reason = failureReason({ errorSummary: summarizeError(err) });
      error ??= wasNotProcessed(err)
        ? `${reason}, so the copy wasn't created. Try again in a few minutes.`
        : `${reason}. ${unconfirmedCopy(service)}`;
    }
  }
  if (created) {
    const { finished } = await startSync(user.id, id, "manual", await getAdaptersForUser(user.id));
    after(() => finished);
  }
  revalidatePath(`/playlists/${id}`);
  revalidatePath("/dashboard");
  return { error };
}

function unconfirmedCopy(service: Provider): string {
  const name = serviceName(service);
  return `sinc couldn't confirm that the copy was created. Check ${name} for a playlist with this name.`;
}

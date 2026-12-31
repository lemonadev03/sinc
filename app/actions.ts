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
  createSyncGroup,
  createSyncGroupWithMirror,
  disconnectProvider,
  refreshProviderPlaylists,
  startSync,
  type CreateGroupOptions,
} from "@/lib/sync/groups";
import { log } from "@/lib/log";
import { copyFailure, requestFailure } from "@/lib/playlists/service-failure";
import { returnPath } from "@/lib/return-path";
import { SERVICES } from "@/lib/services";
import { summarizeError } from "@/lib/sync/engine";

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

/** Reads the person's playlists from each connected service again. One service failing doesn't stop the other. */
export async function refreshPlaylistsAction(): Promise<ActionState> {
  const user = await requireUser();
  const errors: unknown[] = [];
  try {
    const adapters = await getAdaptersForUser(user.id);
    for (const service of SERVICES) {
      const adapter = adapters[service];
      if (adapter) await refreshProviderPlaylists(user.id, service, adapter).catch((error) => errors.push(error));
    }
  } catch (error) {
    errors.push(error);
  }
  revalidatePath("/playlists");
  revalidatePath("/onboarding");
  return errors.length > 0 ? { error: requestFailure(errors) } : { ok: true };
}

/** Syncs one playlist with a new copy on the other service, or two playlists with each other. */
export async function createGroupAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const user = await requireUser();
  const ids = formData.getAll("playlist").map(String).filter(Boolean);

  const [source] = await (await getDb())
    .select({ provider: providerPlaylists.provider, name: providerPlaylists.name })
    .from(providerPlaylists)
    .where(and(eq(providerPlaylists.id, ids[0] ?? ""), eq(providerPlaylists.userId, user.id)));
  const copying = ids.length === 1 && source !== undefined;
  let result;
  try {
    result = copying
      ? await createSyncGroupWithMirror(user.id, ids[0], inBackground)
      : await createSyncGroup(user.id, { providerPlaylistRowIds: ids }, undefined, inBackground);
  } catch (error) {
    log.error("could not add a playlist", { err: summarizeError(error) });
    return { error: copying ? copyFailure(error, source.provider === "spotify" ? "apple" : "spotify", source.name) : requestFailure([error]) };
  }
  if (!result.ok) return { error: result.error };
  revalidatePath("/dashboard");
  revalidatePath("/playlists");
  revalidatePath("/onboarding");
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
import { createMirrorForCanonical } from "@/lib/sync/groups";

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

export async function importSharedAction(formData: FormData): Promise<void> {
  const user = await requireUser();
  const slug = String(formData.get("slug") ?? "");
  const follow = String(formData.get("follow") ?? "") === "true";
  const result = await importShared(user.id, slug, { follow });
  if (!result.ok) redirect(`/shared/${slug}?error=${encodeURIComponent(result.error)}`);
  revalidatePath("/dashboard");
  revalidatePath("/playlists");
  redirect(`/playlists/${result.canonicalPlaylistId}`);
}

export async function detachFollowAction(formData: FormData): Promise<void> {
  const user = await requireUser();
  const canonicalPlaylistId = String(formData.get("canonicalPlaylistId") ?? "");
  await detachFollow(user.id, canonicalPlaylistId);
  revalidatePath(`/playlists/${canonicalPlaylistId}`);
}

export async function suggestTrackAction(formData: FormData): Promise<void> {
  const user = await requireUser();
  const canonicalPlaylistId = String(formData.get("canonicalPlaylistId") ?? "");
  await suggestTrack(user.id, canonicalPlaylistId, {
    title: String(formData.get("title") ?? ""),
    artist: String(formData.get("artist") ?? ""),
    isrc: String(formData.get("isrc") ?? "") || null,
    durationMs: formData.get("durationMs") ? Number(formData.get("durationMs")) : null,
    provider: String(formData.get("provider") ?? "") || null,
    providerTrackId: String(formData.get("providerTrackId") ?? "") || null,
  });
  revalidatePath(`/playlists/${canonicalPlaylistId}`);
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

export async function createMirrorAction(formData: FormData): Promise<void> {
  const user = await requireUser();
  const canonicalPlaylistId = String(formData.get("canonicalPlaylistId") ?? "");
  const provider = String(formData.get("provider") ?? "");
  if (provider !== "spotify" && provider !== "apple") return;
  await createMirrorForCanonical(user.id, canonicalPlaylistId, provider, inBackground);
  revalidatePath(`/playlists/${canonicalPlaylistId}`);
  revalidatePath("/dashboard");
}

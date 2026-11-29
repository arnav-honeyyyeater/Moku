import "server-only";

import { z } from "zod";
import { requireUser } from "./auth";
import { checkDatabase, db, rpc } from "./db";
import { body, enforceOrigin, fail, json, route } from "./http";
import { limit } from "./rate-limit";

const username = z.string().trim().toLowerCase().regex(/^[a-z0-9_]{3,24}$/, "Use 3–24 lowercase letters, digits, or underscores.");
const displayName = z.string().trim().min(1, "Enter your display name.").refine((value) => [...value].length <= 60, "Use up to 60 characters.");
const bio = z.string().trim().refine((value) => [...value].length <= 160, "Use up to 160 characters.");
const studyTag = z.string().trim().min(1).transform((value) => value.replace(/\s+/g, " "))
  .refine((value) => [...value].length <= 32, "Use up to 32 characters per study tag.");
const profileInput = z.object({
  username,
  displayName,
  bio: bio.default(""),
  studyTags: z.array(studyTag).max(8).default([]),
  interests: z.array(studyTag).max(8).optional(),
  university: z.string().trim().max(80).optional(),
});

export const profileColumns = "id,username,display_name,bio,study_tags,avatar_path,banner_path,university,interests";
type ProfileRow = {
  id: string;
  username: string;
  display_name: string;
  bio: string;
  study_tags: string[];
  avatar_path: string | null;
  banner_path?: string | null;
  university?: string;
  interests?: string[];
};

export function profileDto(row: ProfileRow) {
  return {
    id: row.id,
    username: row.username,
    displayName: row.display_name,
    bio: row.bio,
    studyTags: row.study_tags,
    avatarUrl: row.avatar_path ? `/api/profile/avatar/${row.id}?v=${row.avatar_path}` : null,
    ...(row.banner_path !== undefined && { bannerUrl: row.banner_path ? `/api/profile/banner/${row.id}?v=${row.banner_path}` : null }),
    ...(row.university !== undefined && { university: row.university }),
    ...(row.interests !== undefined && { interests: row.interests }),
  };
}

export async function getProfile(id: string) {
  const { data, error } = await db().from("profiles").select(profileColumns).eq("id", id).maybeSingle();
  checkDatabase(error);
  return data ? profileDto(data) : null;
}

export async function requireMember() {
  const user = await requireUser();
  const profile = await getProfile(user.id);
  if (!profile) fail(403, "PROFILE_REQUIRED", "Set up your profile to continue.");
  return { user, profile };
}

export function readProfile(request: Request) {
  return route(async () => {
    const user = await requireUser();
    await limit(request, "read", user.id);
    const params = new URL(request.url).searchParams;
    const handle = params.get("username");
    const id = params.get("id");
    if (handle === null && id === null) {
      const profile = await getProfile(user.id);
      return json(profile ? { profile, relationship: await rpc("moku_profile_relationship", { p_actor: user.id, p_target: user.id }) } : { profile: null });
    }
    let query = db().from("profiles").select(profileColumns);
    query = handle !== null ? query.eq("username", username.parse(handle)) : query.eq("id", z.uuid().parse(id));
    const { data, error } = await query.maybeSingle();
    checkDatabase(error);
    if (!data) fail(404, "NOT_FOUND", "This profile could not be found.");
    const relationship = await rpc("moku_profile_relationship", { p_actor: user.id, p_target: data.id });
    if (relationship?.unavailable) fail(404, "NOT_FOUND", "This profile could not be found.");
    return json({ profile: profileDto(data), relationship });
  });
}

export function saveProfile(request: Request) {
  return route(async () => {
    enforceOrigin(request);
    const user = await requireUser();
    await limit(request, "write", user.id);
    const input = profileInput.parse(await body(request));
    const seen = new Set<string>();
    const tags = input.studyTags.filter((tag) => {
      const key = tag.toLowerCase();
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    const { data, error } = await db().from("profiles").upsert({
      id: user.id,
      username: input.username,
      display_name: input.displayName,
      bio: input.bio,
      study_tags: tags,
      ...(input.university !== undefined && { university: input.university }),
      ...(input.interests !== undefined && { interests: [...new Set(input.interests)] }),
      updated_at: new Date().toISOString(),
    }, { onConflict: "id" }).select(profileColumns).single();
    if (error?.code === "23505") fail(409, "USERNAME_TAKEN", "That username is already taken.");
    checkDatabase(error);
    if (!data) fail(503, "BACKEND_UNAVAILABLE", "The profile could not be saved.");
    return json({ profile: profileDto(data) });
  });
}

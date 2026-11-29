import "server-only";

import { randomUUID } from "node:crypto";
import { z } from "zod";
import { requireUser } from "./auth";
import { checkDatabase, db, rpc } from "./db";
import { body, enforceOrigin, fail, json, route } from "./http";
import { multipart, removeDocument, removeImage, saveDocument, saveImage, serveDocument, serveImage } from "./media";
import { page, pagination } from "./pagination";
import { profileColumns, profileDto, requireMember } from "./profile";
import { limit } from "./rate-limit";

type IdContext = { params: Promise<{ id: string }> };
type CommentContext = { params: Promise<{ id: string; commentId: string }> };
const uid = z.uuid();
const text = (max: number) => z.string().trim().refine((value) => [...value].length <= max, `Use up to ${max} characters.`);
const postText = z.object({ text: text(1_000).optional().default("") });
const tag = text(32).transform((value) => value.toLowerCase());
const postInput = postText.extend({
  postType: z.enum(["general", "question", "resource", "study_update", "poll", "invitation"]).default("general"),
  tags: z.array(tag).max(5).default([]),
  resourceUrl: z.string().max(2048).url().refine((value) => {
    const url = new URL(value);
    return ["http:", "https:"].includes(url.protocol) && !url.username && !url.password;
  }, "Enter a link starting with https:// or http://.").optional(),
  options: z.array(text(80).refine(Boolean)).max(5).default([]),
  eventAt: z.iso.datetime({ offset: true }).optional(),
});

export function readFeed(request: Request) {
  return route(async () => {
    const user = await requireUser();
    await limit(request, "read", user.id);
    const { limit: size, cursorArgs } = pagination(request);
    const query = new URL(request.url).searchParams;
    const filter = z.enum(["all", "following", "questions", "resources", "saved"]).parse(query.get("filter") ?? "all");
    const rows = await rpc("moku_feed_filtered", { p_actor: user.id, p_limit: size + 1, p_filter: filter,
      p_tag: tag.parse(query.get("tag") ?? "") || null, p_author: uid.nullable().parse(query.get("author")), ...cursorArgs });
    return json(page(rows ?? [], size));
  });
}

export function createPost(request: Request) {
  return route(async () => {
    enforceOrigin(request);
    const { user } = await requireMember();
    const id = randomUUID();
    const withImage = request.headers.get("content-type")?.toLowerCase().startsWith("multipart/form-data;");
    await limit(request, withImage ? "image" : "write", user.id);
    let raw: unknown;
    let image: FormDataEntryValue | undefined;
    let attachment: FormDataEntryValue | undefined;
    let imagePath: string | null = null;
    if (withImage) {
      const fields = await multipart(request);
      const images = fields.getAll("image");
      const documents = fields.getAll("document");
      if (images.length + documents.length !== 1) fail(400, "INVALID_INPUT", "Choose one photo or document.");
      image = images[0];
      attachment = documents[0];
      const metadata = fields.get("metadata");
      try { raw = typeof metadata === "string" ? JSON.parse(metadata) : { text: fields.get("text") ?? undefined }; }
      catch { fail(400, "INVALID_INPUT", "The post details were unreadable."); }
    } else {
      raw = await body(request);
    }
    const input = postInput.parse(raw);
    if (input.postType === "poll" && new Set(input.options.map((value) => value.toLowerCase())).size < 2) {
      fail(400, "INVALID_INPUT", "Add at least two different poll options.");
    }
    if (input.postType === "invitation" && (!input.eventAt || Date.parse(input.eventAt) <= Date.now())) {
      fail(400, "INVALID_INPUT", "Choose a future time for your study invitation.");
    }
    if (input.postType === "resource" && !input.resourceUrl && !attachment) fail(400, "INVALID_INPUT", "Add a link or a PDF resource.");
    if (attachment && input.postType !== "resource") fail(400, "INVALID_INPUT", "Choose Resource to attach a PDF.");
    if (!input.text && !image && !attachment && !input.resourceUrl) fail(400, "INVALID_INPUT", "Write something or add an image.");
    if (input.postType !== "general" && input.postType !== "resource" && !input.text) fail(400, "INVALID_INPUT", "Add a title or message.");
    if (image) imagePath = await saveImage(image, `posts/${id}`, 1_600);
    const document = attachment ? await saveDocument(attachment, `posts/${id}`) : null;
    const { error } = await db().from("posts").insert({
      id, author_id: user.id, body: (input.text || document?.name || input.resourceUrl || "").slice(0, 1000) || null, image_path: imagePath,
      post_type: input.postType, subject_tags: [...new Set(input.tags.filter(Boolean))], resource_url: input.resourceUrl ?? null,
      resource_path: document?.path ?? null, resource_name: document?.name ?? null,
      poll_options: input.postType === "poll" ? input.options : [], event_at: input.postType === "invitation" ? input.eventAt : null,
    });
    if (error && (imagePath || document)) {
      const match = await db().from("posts").select("id").eq("id", id).maybeSingle();
      if (!match.error && !match.data) await Promise.all([removeImage(imagePath), document && removeDocument(document.path)]);
    }
    checkDatabase(error);
    return json({ post: await rpc("moku_post", { p_actor: user.id, p_id: id }) }, 201);
  });
}

export function readPost(request: Request, context: IdContext) {
  return route(async () => {
    const user = await requireUser();
    await limit(request, "read", user.id);
    const id = uid.parse((await context.params).id);
    const post = await rpc("moku_post", { p_actor: user.id, p_id: id });
    if (!post) fail(404, "NOT_FOUND", "This post could not be found.");
    return json({ post });
  });
}

export function updatePost(request: Request, context: IdContext) {
  return route(async () => {
    enforceOrigin(request);
    const { user } = await requireMember();
    await limit(request, "write", user.id);
    const id = uid.parse((await context.params).id);
    const input = postText.parse(await body(request));
    let write = db().from("posts").update({ body: input.text || null })
      .eq("id", id).eq("author_id", user.id).eq("kind", "post");
    if (!input.text) write = write.not("image_path", "is", null);
    const { data, error } = await write.select("id").maybeSingle();
    checkDatabase(error);
    if (!data) fail(404, "NOT_FOUND", "This post could not be updated.");
    return json({ post: await rpc("moku_post", { p_actor: user.id, p_id: id }) });
  });
}

export function deletePost(request: Request, context: IdContext) {
  return route(async () => {
    enforceOrigin(request);
    const { user } = await requireMember();
    await limit(request, "write", user.id);
    const id = uid.parse((await context.params).id);
    const { data, error } = await db().from("posts").delete()
      .eq("id", id).eq("author_id", user.id).select("image_path,resource_path").maybeSingle();
    checkDatabase(error);
    if (!data) fail(404, "NOT_FOUND", "This post could not be found.");
    await Promise.all([removeImage(data.image_path), data.resource_path && removeDocument(data.resource_path)]);
    return json({ deleted: true });
  });
}

export function postImage(request: Request, context: IdContext) {
  return route(async () => {
    const user = await requireUser();
    await limit(request, "read", user.id);
    const id = uid.parse((await context.params).id);
    const { data, error } = await db().from("posts").select("image_path,author_id").eq("id", id).maybeSingle();
    checkDatabase(error);
    if (data?.author_id) await checkMediaAudience(user.id, data.author_id);
    return serveImage(data?.image_path ?? null);
  });
}

export function postDocument(request: Request, context: IdContext) {
  return route(async () => {
    const user = await requireUser();
    await limit(request, "read", user.id);
    const id = uid.parse((await context.params).id);
    const { data, error } = await db().from("posts").select("resource_path,resource_name,author_id").eq("id", id).maybeSingle();
    checkDatabase(error);
    if (data) await checkMediaAudience(user.id, data.author_id);
    return serveDocument(data?.resource_path ?? null, data?.resource_name ?? null);
  });
}

function setHeart(request: Request, context: IdContext, hearted: boolean) {
  return route(async () => {
    enforceOrigin(request);
    const { user } = await requireMember();
    await limit(request, "write", user.id);
    const id = uid.parse((await context.params).id);
    return json(await rpc("moku_heart", { p_actor: user.id, p_post: id, p_hearted: hearted }));
  });
}

export const addHeart = (request: Request, context: IdContext) => setHeart(request, context, true);
export const removeHeart = (request: Request, context: IdContext) => setHeart(request, context, false);

export function readComments(request: Request, context: IdContext) {
  return route(async () => {
    const user = await requireUser();
    await limit(request, "read", user.id);
    const id = uid.parse((await context.params).id);
    const { limit: size, cursorArgs } = pagination(request);
    const rows = await rpc("moku_thread_comments", { p_actor: user.id, p_post: id, p_limit: size + 1, ...cursorArgs });
    return json(page(rows ?? [], size));
  });
}

export function createComment(request: Request, context: IdContext) {
  return route(async () => {
    enforceOrigin(request);
    const { user } = await requireMember();
    await limit(request, "write", user.id);
    const id = uid.parse((await context.params).id);
    const input = z.object({ text: text(500).refine(Boolean, "Write a comment."), parentId: uid.optional() }).parse(await body(request));
    return json({ comment: await rpc("moku_add_reply", { p_actor: user.id, p_post: id, p_body: input.text, p_parent: input.parentId ?? null }) }, 201);
  });
}

export function deleteComment(request: Request, context: CommentContext) {
  return route(async () => {
    enforceOrigin(request);
    const { user } = await requireMember();
    await limit(request, "write", user.id);
    const { id, commentId } = z.object({ id: uid, commentId: uid }).parse(await context.params);
    const { data, error } = await db().from("post_comments").delete()
      .eq("post_id", id).eq("id", commentId).eq("author_id", user.id).select("id").maybeSingle();
    checkDatabase(error);
    if (!data) fail(404, "NOT_FOUND", "This comment could not be found.");
    return json({ deleted: true });
  });
}

export function discover(request: Request) {
  return route(async () => {
    const user = await requireUser();
    await limit(request, "read", user.id);
    const q = text(64).parse(new URL(request.url).searchParams.get("q") ?? "");
    return json({ items: q.length === 1 ? [] : await rpc("moku_directory", { p_actor: user.id, p_query: q }) });
  });
}

export function readNotes(request: Request) {
  return route(async () => {
    const user = await requireUser();
    await limit(request, "read", user.id);
    const [notes, hidden] = await Promise.all([rpc("moku_notes"), rpc("moku_hidden_members", { p_actor: user.id })]);
    const excluded = new Set<string>(hidden ?? []);
    return json({ items: (notes ?? []).filter((note: { id: string }) => !excluded.has(note.id)) });
  });
}

export function saveNote(request: Request) {
  return route(async () => {
    enforceOrigin(request);
    const { user } = await requireMember();
    await limit(request, "write", user.id);
    const input = z.object({ text: text(60).nullish() }).parse(await body(request));
    return json({ note: await rpc("moku_save_note", { p_actor: user.id, p_body: input.text || null }) });
  });
}

export function deleteNote(request: Request) {
  return route(async () => {
    enforceOrigin(request);
    const { user } = await requireMember();
    await limit(request, "write", user.id);
    checkDatabase((await db().from("notes").delete().eq("user_id", user.id)).error);
    return json({ deleted: true });
  });
}

async function checkMediaAudience(viewer: string, owner: string) {
  if (viewer === owner) return;
  const link = await rpc("moku_profile_relationship", { p_actor: viewer, p_target: owner });
  if (link?.unavailable) fail(404, "NOT_FOUND", "This item could not be found.");
}

type ProfileImage = "avatar_path" | "banner_path";

function profileImage(column: ProfileImage, request: Request, context: IdContext) {
  return route(async () => {
    const user = await requireUser();
    await limit(request, "read", user.id);
    const id = uid.parse((await context.params).id);
    const { data, error } = await db().from("profiles").select("avatar_path,banner_path").eq("id", id).maybeSingle();
    checkDatabase(error);
    await checkMediaAudience(user.id, id);
    return serveImage(data?.[column] ?? null);
  });
}

async function replaceProfileImage(userId: string, column: ProfileImage, path: string | null) {
  const current = await db().from("profiles").select("avatar_path,banner_path").eq("id", userId).maybeSingle();
  if (current.error || !current.data) {
    await removeImage(path);
    checkDatabase(current.error);
    fail(403, "PROFILE_REQUIRED", "Set up your profile to continue.");
  }
  const previous = current.data[column];
  let operation = db().from("profiles").update({ [column]: path, updated_at: new Date().toISOString() }).eq("id", userId);
  operation = previous ? operation.eq(column, previous) : operation.is(column, null);
  const { data, error } = await operation.select(profileColumns).maybeSingle();
  if (error && path) {
    const actual = await db().from("profiles").select("avatar_path,banner_path").eq("id", userId).maybeSingle();
    if (!actual.error && actual.data?.[column] !== path) await removeImage(path);
  }
  checkDatabase(error);
  if (!data) {
    await removeImage(path);
    fail(409, "AVATAR_CHANGED", "The profile photo changed in another tab. Try again.");
  }
  await removeImage(previous);
  return json({ profile: profileDto(data) });
}

function createProfileImage(request: Request, column: ProfileImage) {
  return route(async () => {
    enforceOrigin(request);
    const { user } = await requireMember();
    await limit(request, "image", user.id);
    const fields = await multipart(request);
    const images = fields.getAll("image");
    if (images.length !== 1) fail(400, "INVALID_INPUT", "Choose one image.");
    const path = column === "avatar_path"
      ? await saveImage(images[0], `avatars/${user.id}`, 512)
      : await saveImage(images[0], `banners/${user.id}`, 1600);
    return replaceProfileImage(user.id, column, path);
  });
}

function deleteProfileImage(request: Request, column: ProfileImage) {
  return route(async () => {
    enforceOrigin(request);
    const { user } = await requireMember();
    await limit(request, "write", user.id);
    return replaceProfileImage(user.id, column, null);
  });
}

export const avatarImage = (request: Request, context: IdContext) => profileImage("avatar_path", request, context);
export const bannerImage = (request: Request, context: IdContext) => profileImage("banner_path", request, context);
export const createAvatar = (request: Request) => createProfileImage(request, "avatar_path");
export const createBanner = (request: Request) => createProfileImage(request, "banner_path");
export const deleteAvatar = (request: Request) => deleteProfileImage(request, "avatar_path");
export const deleteBanner = (request: Request) => deleteProfileImage(request, "banner_path");

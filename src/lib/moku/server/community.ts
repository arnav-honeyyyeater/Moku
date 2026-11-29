import "server-only";

import { z } from "zod";
import { checkDatabase, db, rpc } from "./db";
import { body, enforceOrigin, json, route } from "./http";
import { page, pagination } from "./pagination";
import { profileColumns, profileDto, requireMember } from "./profile";
import { limit } from "./rate-limit";

const id = z.uuid();
const reason = z.string().trim().min(1).max(500);
const relationship = z.discriminatedUnion("action", [
  z.object({ action: z.enum(["follow", "mute", "block"]), value: z.boolean() }),
  z.object({ action: z.literal("report"), reason }),
]);
const postAction = z.discriminatedUnion("action", [
  z.object({ action: z.literal("bookmark"), value: z.boolean() }),
  z.object({ action: z.literal("vote"), choice: z.number().int().min(1).max(5) }),
  z.object({ action: z.literal("accept"), commentId: id.nullable() }),
  z.object({ action: z.literal("report"), reason }),
]);
const preferenceColumns = "directory_visible,notify_social,quiet_focus";
const preferences = z.object({ directoryVisible: z.boolean(), notifySocial: z.boolean(), quietFocus: z.boolean() });

function preferenceDto(row: { directory_visible: boolean; notify_social: boolean; quiet_focus: boolean }) {
  return { directoryVisible: row.directory_visible, notifySocial: row.notify_social, quietFocus: row.quiet_focus };
}

export function readMemberSettings(request: Request) {
  return route(async () => {
    const { user } = await requireMember();
    await limit(request, "read", user.id);
    const [prefs, restrictions] = await Promise.all([
      db().from("profiles").select(preferenceColumns).eq("id", user.id).single(),
      db().from("member_safety").select("target_id,kind").eq("user_id", user.id).limit(250),
    ]);
    checkDatabase(prefs.error);
    checkDatabase(restrictions.error);
    const ids = [...new Set((restrictions.data ?? []).map(({ target_id }) => target_id))];
    const people = ids.length ? await db().from("profiles").select(profileColumns).in("id", ids) : { data: [], error: null };
    checkDatabase(people.error);
    const members = new Map((people.data ?? []).map((person) => [person.id, profileDto(person)]));
    return json({ preferences: preferenceDto(prefs.data!), restrictions: (restrictions.data ?? []).map(({ kind, target_id }) => ({ kind, profile: members.get(target_id) })).filter((item) => item.profile) });
  });
}

export function saveMemberSettings(request: Request) {
  return route(async () => {
    enforceOrigin(request);
    const { user } = await requireMember();
    await limit(request, "write", user.id);
    const input = preferences.parse(await body(request));
    const { data, error } = await db().from("profiles").update({
      directory_visible: input.directoryVisible,
      notify_social: input.notifySocial,
      quiet_focus: input.quietFocus,
    }).eq("id", user.id).select(preferenceColumns).single();
    checkDatabase(error);
    return json({ preferences: preferenceDto(data!) });
  });
}

export function changeRelationship(request: Request, context: { params: Promise<{ id: string }> }) {
  return route(async () => {
    enforceOrigin(request);
    const { user } = await requireMember();
    await limit(request, "write", user.id);
    const target = id.parse((await context.params).id);
    const input = relationship.parse(await body(request));
    return json({ relationship: await rpc("moku_set_relationship", {
      p_actor: user.id, p_target: target, p_action: input.action,
      p_value: "value" in input ? input.value : true,
      p_reason: "reason" in input ? input.reason : null,
    }) });
  });
}

export function updatePostInteraction(request: Request, context: { params: Promise<{ id: string }> }) {
  return route(async () => {
    enforceOrigin(request);
    const { user } = await requireMember();
    await limit(request, "write", user.id);
    const postId = id.parse((await context.params).id);
    const input = postAction.parse(await body(request));
    return json({ post: await rpc("moku_post_action", {
      p_actor: user.id, p_post: postId, p_action: input.action,
      p_value: "value" in input ? input.value : true,
      p_choice: "choice" in input ? input.choice : null,
      p_comment: "commentId" in input ? input.commentId : null,
      p_reason: "reason" in input ? input.reason : null,
    }) });
  });
}

export function readNotifications(request: Request) {
  return route(async () => {
    const { user } = await requireMember();
    await limit(request, "read", user.id);
    const { limit: size, cursorArgs } = pagination(request);
    const [inbox, prefs] = await Promise.all([
      rpc("moku_notifications", { p_actor: user.id, p_limit: size + 1, ...cursorArgs }),
      db().from("profiles").select("quiet_focus").eq("id", user.id).single(),
    ]);
    checkDatabase(prefs.error);
    return json({ ...page(inbox.items, size), unread: inbox.unread, quietFocus: prefs.data?.quiet_focus ?? true });
  });
}

export function markNotifications(request: Request) {
  return route(async () => {
    enforceOrigin(request);
    const { user } = await requireMember();
    await limit(request, "write", user.id);
    const input = z.object({ id: id.nullable() }).parse(await body(request));
    await rpc("moku_read_notifications", { p_actor: user.id, p_id: input.id });
    return json({ saved: true });
  });
}

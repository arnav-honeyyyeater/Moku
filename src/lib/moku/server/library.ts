import "server-only";

import { z } from "zod";
import { studyMinutes } from "../workspace-types";
import { db, rpc } from "./db";
import { body, enforceOrigin, fail, json, route } from "./http";
import { requireMember } from "./profile";
import { limit } from "./rate-limit";

const tableId = z.uuid();
const table = { tableId };
const required = (max: number) => z.string().trim().min(1).max(max);
const command = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("create"), ...table,
    title: required(56), subject: required(32), objective: required(80),
    visibility: z.enum(["campus", "connections", "invite"]), capacity: z.number().int().min(2).max(8),
    scheduledAt: z.iso.datetime().nullish(),
  }),
  z.object({ action: z.enum(["join", "leave", "decline"]), ...table }),
  z.object({ action: z.literal("start"), ...table, requestId: z.uuid(), mode: z.string().refine((value) => !!studyMinutes(value)) }),
  z.object({ action: z.literal("invite"), ...table, username: z.string().trim().toLowerCase().regex(/^[a-z0-9_]{3,24}$/) }),
]);
const presence = z.object({
  audience: z.enum(["campus", "connections", "private"]),
  shareSubject: z.boolean(),
  shareTimer: z.boolean(),
  kind: z.enum(["available", "looking", "subject", "dnd", "away"]).nullable(),
  subject: required(48).nullable(),
}).refine((value) => value.kind !== "subject" || value.subject !== null, { message: "Enter a subject for your status." });

const conflict: Record<string, string> = {
  ACTIVE_TIMER: "Someone at the table has an active timer. End it before starting together.",
  ALREADY_JOINED: "Leave your current table before joining another.",
  NEED_PARTNER: "At least two members must join before you can start.",
  ROOM_RESTRICTED: "This group cannot start together with the current safety settings.",
  ROUND_IN_PROGRESS: "Wait until the current focus and break finish before joining or starting.",
  TABLE_FULL: "Every seat is taken at this table.",
  INVALID_SCHEDULE: "Choose a future start time within the next seven days.",
  ROUND_SCHEDULED: "You can start the round up to five minutes before the scheduled time.",
  INVITATION_DECLINED: "This student declined their invitation to this table.",
};

export function readLibrary(request: Request) {
  return route(async () => {
    const { user } = await requireMember();
    await limit(request, "read", user.id);
    const selected = new URL(request.url).searchParams.get("table");
    return json(await rpc("moku_library", { p_actor: user.id, p_table: selected === null ? null : tableId.parse(selected) }));
  });
}

export function tableAction(request: Request) {
  return route(async () => {
    enforceOrigin(request);
    const { user } = await requireMember();
    await limit(request, "write", user.id);
    const { action, tableId, ...args } = command.parse(await body(request));
    const result = await rpc("moku_table_action", { p_actor: user.id, p_action: action, p_table: tableId, p_args: args });
    if (result.code) fail(409, result.code, conflict[result.code] || "Refresh this table and try again.");
    return json(result);
  });
}

export function preferencesPresence(request: Request) {
  return route(async () => {
    const write = request.method === "POST";
    if (write) enforceOrigin(request);
    const { user } = await requireMember();
    await limit(request, write ? "write" : "read", user.id);
    const input = write ? presence.parse(await body(request)) : null;
    const result = await rpc("moku_presence", {
      p_actor: user.id,
      ...(input ? {
        p_audience: input.audience, p_subject: input.shareSubject,
        p_timer: input.shareTimer, p_kind: input.kind, p_topic: input.subject,
      } : {}),
    });
    return json(result);
  });
}

export function shareFocus(request: Request) {
  return route(async () => {
    enforceOrigin(request);
    const { user } = await requireMember();
    await limit(request, "write", user.id);
    const { audience } = z.object({ audience: z.enum(["connections", "private"]) }).parse(await body(request));
    const { error } = await db().from("profiles").update({ presence_audience: audience }).eq("id", user.id);
    if (error) fail(503, "PRESENCE_UNAVAILABLE", "Could not change focus sharing. Try again.");
    return json({ audience });
  });
}

export function friendFocus(request: Request) {
  return route(async () => {
    const { user } = await requireMember();
    await limit(request, "read", user.id);
    return json(await rpc("moku_friend_focus", { p_actor: user.id }));
  });
}

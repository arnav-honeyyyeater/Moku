import "server-only";

import { z } from "zod";
import { studyMinutes } from "@/lib/moku/workspace-types";
import { checkDatabase, db, rpc } from "./db";
import { body, enforceOrigin, fail, json, route } from "./http";
import { requireMember } from "./profile";
import { limit } from "./rate-limit";

const action = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("start"),
    mode: z.string().refine((value) => studyMinutes(value) !== null, "Enter a valid focus and break length."),
    topic: z.string().trim().max(80).nullish(),
    requestId: z.uuid(),
    subjectId: z.uuid().nullish(),
    taskId: z.uuid().nullish(),
  }),
  z.object({
    action: z.enum(["pause", "resume", "end"]),
    sessionId: z.uuid(),
    revision: z.number().int().positive().max(2_147_483_647),
  }),
]);

export function readStudy(request: Request) {
  return route(async () => {
    const { user } = await requireMember();
    await limit(request, "read", user.id);
    return json(await rpc("moku_study_state", { p_actor: user.id }));
  });
}

export function readStudyHistory(request: Request) {
  return route(async () => {
    const { user } = await requireMember();
    await limit(request, "read", user.id);
    const today = new Intl.DateTimeFormat("sv-SE", {
      timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit",
    }).format(new Date());
    const midnight = Date.parse(today + "T00:00:00Z");
    const days = Array.from({ length: 7 }, (_, index) => ({
      date: new Date(midnight - (6 - index) * 86_400_000).toISOString().slice(0, 10),
      seconds: 0,
      sessions: 0,
    }));
    const totals = new Map(days.map((day) => [day.date, day]));
    const { data, error } = await db().from("study_sessions")
      .select("topic,mode,focus_ist_date")
      .eq("user_id", user.id)
      .not("focus_completed_at", "is", null)
      .gte("focus_ist_date", days[0].date)
      .lte("focus_ist_date", today)
      .order("focus_completed_at", { ascending: false });
    checkDatabase(error);
    const recent = [];
    for (const row of data ?? []) {
      const day = totals.get(row.focus_ist_date);
      if (!day) continue;
      const seconds = (studyMinutes(row.mode)?.focus ?? 25) * 60;
      day.seconds += seconds;
      day.sessions += 1;
      if (recent.length < 4) recent.push({ date: day.date, topic: row.topic as string, seconds });
    }
    return json({ days, recent });
  });
}

export function commandStudy(request: Request) {
  return route(async () => {
    enforceOrigin(request);
    const { user } = await requireMember();
    await limit(request, "write", user.id);
    const input = action.parse(await body(request));
    const result = input.action === "start" && (input.subjectId || input.taskId)
      ? await rpc("moku_start_workspace", {
        p_actor: user.id, p_request: input.requestId, p_mode: input.mode,
        p_topic: input.topic || "Focus session", p_subject: input.subjectId ?? null, p_task: input.taskId ?? null,
      })
      : await rpc("moku_study_command", {
      p_actor: user.id,
      p_action: input.action,
      ...(input.action === "start"
        ? { p_mode: input.mode, p_topic: input.topic || "Focus session", p_request: input.requestId }
        : { p_session: input.sessionId, p_revision: input.revision }),
    });
    if (result.conflict) {
      return json({
        session: result.session, todaySeconds: result.todaySeconds, istDate: result.istDate, serverNow: result.serverNow,
        error: { code: "TIMER_CHANGED", message: "The timer changed. It has been refreshed." },
      }, 409);
    }
    return json(result);
  });
}

export function publishStudyCard(request: Request) {
  return route(async () => {
    enforceOrigin(request);
    const { user } = await requireMember();
    await limit(request, "write", user.id);
    const input = z.object({ label: z.string().trim().refine((value) => [...value].length <= 60, "Use up to 60 characters.").optional() })
      .parse(await body(request));
    const post = await rpc("moku_study_card", { p_actor: user.id, p_label: input.label ?? null });
    if (!post) fail(409, "NO_STUDY_TIME", "Finish a focus session before sharing your hours.");
    return json({ post });
  });
}

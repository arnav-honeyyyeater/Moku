import "server-only";

import { randomUUID } from "node:crypto";
import { z } from "zod";
import { deskItems } from "../workspace-types";
import { checkDatabase, db, rpc } from "./db";
import { body, enforceOrigin, fail, json, route } from "./http";
import { multipart, removeDocument, saveDocument, serveDocument } from "./media";
import { requireMember } from "./profile";
import { limit } from "./rate-limit";

const id = z.uuid();
const nextId = id.optional();
const subjectId = id.nullable().default(null);
const bounded = (size: number) => z.string().trim().max(size);
const name = (size: number) => bounded(size).min(1);
const task = z.object({ action: z.literal("task"), id: nextId, title: name(100), subjectId, dueOn: z.iso.date().nullable(), priority: z.enum(["low", "normal", "high"]) });
const subject = z.object({ action: z.literal("subject"), id: nextId, name: name(48), objective: bounded(200), color: z.enum(["sage", "amber", "slate", "berry"]) });
const candidateLink = z.string().max(2048).url().refine((value) => {
  try { const url = new URL(value); return ["http:", "https:"].includes(url.protocol) && !url.username && !url.password; }
  catch { return false; }
});
const entry = z.object({ action: z.literal("entry"), id: nextId, kind: z.enum(["note", "link", "document", "answer"]), title: name(120), text: bounded(4000).default(""), subjectId, link: candidateLink.optional(), answerId: id.optional() });
const command = z.discriminatedUnion("action", [task, subject, entry,
  z.object({ action: z.literal("complete"), id, completed: z.boolean() }),
  z.object({ action: z.literal("delete"), id, item: z.enum(["task", "subject", "entry"]) }),
  z.object({ action: z.literal("reorder"), ids: z.array(id).min(1).max(100) }),
  z.object({ action: z.literal("goals"), daily: z.number().int().min(5).max(600), weekly: z.number().int().min(5).max(4200), deskItem: z.enum(["notebook", "seedling", "fern", "lamp"]) }),
  z.object({ action: z.literal("week"), date: z.iso.date(), text: bounded(1600) }),
  z.object({ action: z.literal("session"), id, text: bounded(1000) }),
]);

export function istToday() {
  return new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
}

function shiftDate(date: string, days: number) {
  return new Date(Date.parse(date + "T00:00:00Z") + days * 86_400_000).toISOString().slice(0, 10);
}

export function readWorkspace(request: Request) {
  return route(async () => {
    const { user } = await requireMember();
    await limit(request, "read", user.id);
    const today = istToday();
    const weekOf = shiftDate(today, -((new Date(today).getUTCDay() + 6) % 7));
    const query = new URL(request.url).searchParams;
    const view = query.get("view");
    const onlySubjects = view === "subjects";
    const subjects = await db().from("study_subjects").select("id,name,objective,color").eq("user_id", user.id).order("name").limit(100);
    checkDatabase(subjects.error);
    if (onlySubjects) return json({ subjects: subjects.data });
    if (view === "focus") {
      const tasks = await db().from("study_tasks").select("id,title,subject_id")
        .eq("user_id", user.id).is("completed_at", null).order("position").limit(100);
      checkDatabase(tasks.error);
      return json({ subjects: subjects.data, tasks: tasks.data });
    }
    const [tasks, entries, goals, reflection, stats] = await Promise.all([
      db().from("study_tasks").select("id,title,subject_id,due_on,priority,completed_at").eq("user_id", user.id).order("position").order("created_at").order("id").limit(100),
      db().from("bookshelf_entries").select("id,title,subject_id,kind,body,link,file_name,answer_id").eq("user_id", user.id).order("updated_at", { ascending: false }).limit(100),
      db().from("study_goals").select("daily_minutes,weekly_minutes,desk_item").eq("user_id", user.id).maybeSingle(),
      db().from("study_reflections").select("body").eq("user_id", user.id).eq("week_of", weekOf).maybeSingle(),
      rpc("moku_workspace_stats", { p_actor: user.id, p_start: shiftDate(today, -62), p_end: today }),
    ]);
    [tasks.error, entries.error, goals.error, reflection.error].forEach(checkDatabase);
    const answerIds = (entries.data ?? []).flatMap((item) => item.answer_id ? [item.answer_id] : []);
    const answers = answerIds.length ? await db().from("post_comments").select("id,post_id").in("id", answerIds) : { data: [], error: null };
    checkDatabase(answers.error);
    const links = new Map((answers.data ?? []).map((answer) => [answer.id, `/posts/${answer.post_id}#comment-${answer.id}`]));
    return json({ today, weekOf, subjects: subjects.data, tasks: tasks.data,
      entries: (entries.data ?? []).map((item) => ({ ...item, answerPath: item.answer_id ? links.get(item.answer_id) : undefined })),
      goals: goals.data ?? { daily_minutes: 25, weekly_minutes: 150, desk_item: "notebook" }, reflection: reflection.data?.body ?? "", stats });
  });
}

async function saveEntry(owner: string, data: z.infer<typeof entry>, attachment: FormDataEntryValue | null) {
  const existing = data.id ? await db().from("bookshelf_entries").select("file_path,file_name,kind,answer_id").eq("user_id", owner).eq("id", data.id).maybeSingle() : null;
  if (existing) {
    checkDatabase(existing.error);
    if (!existing.data) fail(404, "NOT_FOUND", "This saved item could not be found.");
    if (existing.data.kind !== data.kind) fail(400, "INVALID_INPUT", "Keep the saved item’s current type.");
  }
  const itemId = data.id ?? randomUUID();
  const answerId = data.answerId ?? existing?.data?.answer_id ?? null;
  if (data.kind === "answer" && !data.id) {
    if (!answerId) fail(400, "INVALID_INPUT", "Choose an answer to save.");
    const { data: answer, error } = await db().from("post_comments").select("author_id,post_id").eq("id", answerId).maybeSingle();
    checkDatabase(error);
    if (!answer || !await rpc("moku_post", { p_actor: owner, p_id: answer.post_id })) fail(404, "NOT_FOUND", "This answer is unavailable.");
    const relationship = await rpc("moku_profile_relationship", { p_actor: owner, p_target: answer.author_id });
    if (relationship?.unavailable) fail(404, "NOT_FOUND", "This answer is unavailable.");
  }
  if (data.kind === "link" && !data.link) fail(400, "INVALID_INPUT", "Enter a valid link.");
  if (attachment && data.kind !== "document") fail(400, "INVALID_INPUT", "Choose Document to attach a PDF.");
  const oldPath = existing?.data?.file_path ?? null;
  const file = attachment ? await saveDocument(attachment, `bookshelf/${owner}/${itemId}`) : null;
  if (data.kind === "document" && !file && !oldPath) fail(400, "INVALID_INPUT", "Choose a PDF to save.");
  const changes = { subject_id: data.subjectId, title: data.title, body: data.text, link: data.kind === "link" ? data.link : null,
    file_path: file?.path ?? oldPath, file_name: file?.name ?? existing?.data?.file_name ?? null, answer_id: data.kind === "answer" ? answerId : null, updated_at: new Date().toISOString() };
  let result;
  if (data.id) {
    const write = db().from("bookshelf_entries").update(changes).eq("user_id", owner).eq("id", data.id);
    result = await (oldPath ? write.eq("file_path", oldPath) : write.is("file_path", null)).select("id").maybeSingle();
  } else {
    result = await db().from("bookshelf_entries").insert({ id: itemId, user_id: owner, kind: data.kind, ...changes }).select("id").maybeSingle();
  }
  if (!result.data && file) {
    const found = await db().from("bookshelf_entries").select("file_path").eq("id", itemId).eq("user_id", owner).maybeSingle();
    if (!found.error && found.data?.file_path !== file.path) await removeDocument(file.path);
  }
  checkDatabase(result.error);
  if (!result.data) fail(409, "CONFLICT", "This item changed in another tab. Try again.");
  if (oldPath && file) await removeDocument(oldPath);
  return itemId;
}

export function writeWorkspace(request: Request) {
  return route(async () => {
    enforceOrigin(request);
    const { user } = await requireMember();
    const uploads = request.headers.get("content-type")?.startsWith("multipart/form-data;");
    await limit(request, uploads ? "image" : "write", user.id);
    let raw: unknown;
    let file: FormDataEntryValue | null = null;
    if (uploads) {
      const fields = await multipart(request);
      file = fields.get("document");
      try { raw = JSON.parse(String(fields.get("metadata"))); }
      catch { fail(400, "INVALID_INPUT", "The saved item could not be read."); }
    } else raw = await body(request);
    const input = command.parse(raw);
    const owner = user.id;
    if (uploads && input.action !== "entry") fail(400, "INVALID_INPUT", "Choose a document on the Bookshelf.");
    switch (input.action) {
      case "entry": return json({ id: await saveEntry(owner, input, file) });
      case "task": {
        const record = { title: input.title, subject_id: input.subjectId, due_on: input.dueOn, priority: input.priority };
        const table = db().from("study_tasks");
        const write = input.id ? table.update(record).eq("id", input.id).eq("user_id", owner) : table.insert({ user_id: owner, ...record });
        const response = await write.select("id").maybeSingle();
        checkDatabase(response.error);
        if (!response.data) fail(404, "NOT_FOUND", "This task could not be found.");
        return json(response.data);
      }
      case "subject": {
        const record = { name: input.name, objective: input.objective, color: input.color };
        const table = db().from("study_subjects");
        const write = input.id ? table.update(record).eq("id", input.id).eq("user_id", owner) : table.insert({ user_id: owner, ...record });
        const response = await write.select("id").maybeSingle();
        checkDatabase(response.error);
        if (!response.data) fail(404, "NOT_FOUND", "This subject could not be found.");
        return json(response.data);
      }
      case "complete": {
        const response = await db().from("study_tasks").update({ completed_at: input.completed ? new Date().toISOString() : null }).eq("user_id", owner).eq("id", input.id).select("id").maybeSingle();
        checkDatabase(response.error);
        if (!response.data) fail(404, "NOT_FOUND", "This task could not be found.");
        return json(response.data);
      }
      case "delete": {
        const table = { task: "study_tasks", subject: "study_subjects", entry: "bookshelf_entries" }[input.item];
        const deleted = await db().from(table).delete().eq("user_id", owner).eq("id", input.id).select(input.item === "entry" ? "id,file_path" : "id").maybeSingle();
        checkDatabase(deleted.error);
        if (!deleted.data) fail(404, "NOT_FOUND", "This item could not be found.");
        if ("file_path" in deleted.data && typeof deleted.data.file_path === "string") await removeDocument(deleted.data.file_path);
        return json({ deleted: true });
      }
      case "reorder":
        await rpc("moku_reorder_tasks", { p_actor: owner, p_ids: input.ids });
        break;
      case "goals": {
        const required = deskItems[input.deskItem].sessions;
        if (required) {
          const total = await db().from("study_sessions").select("id", { count: "exact", head: true }).eq("user_id", owner).not("focus_completed_at", "is", null);
          checkDatabase(total.error);
          if ((total.count ?? 0) < required) fail(403, "MILESTONE_REQUIRED", "Finish more focus sessions to unlock this desk item.");
        }
        checkDatabase((await db().from("study_goals").upsert({ user_id: owner, daily_minutes: input.daily, weekly_minutes: input.weekly, desk_item: input.deskItem })).error);
        break;
      }
      case "week": {
        if (new Date(input.date).getUTCDay() !== 1 || input.date > istToday()) fail(400, "INVALID_INPUT", "Choose an active or past study week.");
        const saved = input.text ? await db().from("study_reflections").upsert({ user_id: owner, week_of: input.date, body: input.text, updated_at: new Date().toISOString() })
          : await db().from("study_reflections").delete().eq("user_id", owner).eq("week_of", input.date);
        checkDatabase(saved.error);
        break;
      }
      case "session": {
        const saved = await db().from("study_sessions").update({ reflection: input.text || null }).eq("user_id", owner).eq("id", input.id).not("focus_completed_at", "is", null).select("id").maybeSingle();
        checkDatabase(saved.error);
        if (!saved.data) fail(404, "NOT_FOUND", "This completed session could not be found.");
        break;
      }
    }
    return json({ saved: true });
  });
}

export function workspaceDocument(request: Request, context: { params: Promise<{ id: string }> }) {
  return route(async () => {
    const { user } = await requireMember();
    await limit(request, "read", user.id);
    const item = id.parse((await context.params).id);
    const { data, error } = await db().from("bookshelf_entries").select("file_path,file_name").eq("user_id", user.id).eq("id", item).maybeSingle();
    checkDatabase(error);
    return serveDocument(data?.file_path ?? null, data?.file_name ?? null);
  });
}

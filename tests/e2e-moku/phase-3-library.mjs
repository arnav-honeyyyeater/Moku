import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { createServerClient } from "@supabase/ssr";
import { createClient } from "@supabase/supabase-js";
import { resolvePlaywright } from "./lib/config.mjs";

const preview = process.env.MOKU_LIBRARY_TEST_PREVIEW;
const origin = preview ? new URL(preview).origin : "http://localhost:3000";
if (preview) assert.match(origin, /^https:\/\/moku-study-in-sync-[a-z0-9]+-just-me-a519\.vercel\.app$/);
const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
assert.equal(new URL(url).hostname, "uowunmtedxbjqlxnjxkm.supabase.co", "The Library rehearsal uses isolated Supabase.");
const auth = { auth: { persistSession: false, autoRefreshToken: false } };
const admin = createClient(url, process.env.SUPABASE_SECRET_KEY, auth);
const browser = await resolvePlaywright().chromium.launch({ channel: "chrome" });
const testTag = randomBytes(3).toString("hex");
const accounts = [];
const browserErrors = [];

async function student(label, width) {
  const username = `table_${label}_${testTag}`;
  const email = `${username}@example.com`;
  const password = randomBytes(24).toString("base64url");
  const created = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  assert.ifError(created.error);
  const id = created.data.user.id;
  accounts.push(id);
  assert.ifError((await admin.from("profiles").insert({ id, username, display_name: `Library ${label}`, study_tags: ["calculus"] })).error);
  let cookies = [];
  const client = createServerClient(url, key, { cookies: { getAll: () => cookies, setAll: (items) => { cookies = items; } } });
  const signedIn = await client.auth.signInWithPassword({ email, password });
  assert.ifError(signedIn.error);
  const context = await browser.newContext({ viewport: { width, height: 840 }, reducedMotion: "reduce" });
  await context.addCookies(cookies.filter(({ value }) => value).map(({ name, value }) => ({ name, value, url: origin, httpOnly: true })));
  const page = await context.newPage();
  if (preview) await page.goto(preview, { waitUntil: "domcontentloaded" });
  page.on("pageerror", (cause) => browserErrors.push(cause.message));
  page.on("response", (response) => { if (response.status() >= 500 && response.url().startsWith(origin)) browserErrors.push(new URL(response.url()).pathname); });
  return { id, username, access: signedIn.data.session.access_token, context, page };
}

function api(person, path, method = "GET", data) {
  return person.context.request.fetch(origin + path, { method, data, headers: { origin } });
}

function command(person, data) {
  return api(person, "/api/library", "POST", data);
}

async function study(person) {
  return (await api(person, "/api/study")).json();
}

try {
  const [host, member, visitor] = await Promise.all([student("host", 1440), student("member", 390), student("guest", 390)]);
  for (const [source, target] of [[host, member], [member, host]]) {
    const followed = await api(source, `/api/connections/${target.id}`, "PATCH", { action: "follow", value: true });
    assert.equal(followed.status(), 200);
  }
  await Promise.all([member.page.goto(origin + "/library"), host.page.goto(origin + "/focus")]);
  const friends = member.page.getByRole("region", { name: "Friends studying" });
  await friends.getByText("Friends appear here when they share a study session.").waitFor();
  const shareControl = host.page.getByRole("button", { name: "Share focus with friends", exact: true });
  await shareControl.waitFor();
  assert.equal((await api(host, "/api/study", "POST", { action: "start", requestId: randomUUID(), mode: "7/3", topic: "A private session objective" })).status(), 200);
  const privateFriends = await (await api(member, "/api/library/friends")).json();
  assert.deepEqual(privateFriends, { connections: 1, studying: [] });
  await shareControl.click();
  await friends.getByRole("link", { name: /Library host.*Focusing/ }).waitFor({ timeout: 10_000 });
  const strangers = await (await api(visitor, "/api/library/friends")).json();
  assert.deepEqual(strangers, { connections: 0, studying: [] });
  const visible = await (await api(member, "/api/discover?q=" + host.username)).json();
  const hidden = await (await api(visitor, "/api/discover?q=" + host.username)).json();
  assert.equal(visible.items[0].activity.status, "focusing");
  assert.equal(visible.items[0].activity.subject, null);
  assert.equal(visible.items[0].activity.deadlineAt, null);
  assert.equal(hidden.items[0].activity, null);
  assert.deepEqual(visible.items[0].sharedInterests, ["calculus"]);
  const prior = (await study(host)).session;
  assert.equal((await api(host, "/api/study", "POST", { action: "end", sessionId: prior.id, revision: prior.revision })).status(), 200);
  await friends.getByText("Friends appear here when they share a study session.").waitFor({ timeout: 10_000 });

  await host.page.goto(origin + "/library");
  await host.page.getByRole("heading", { name: "The Living Library" }).waitFor();
  await host.page.getByRole("button", { name: "Create table" }).click();
  await host.page.getByLabel("Table name").fill("Derivatives table");
  await host.page.getByLabel("Subject", { exact: true }).fill("Calculus");
  await host.page.getByLabel("Study objective").fill("Practice the chain rule");
  const createResult = host.page.waitForResponse((response) => response.url().endsWith("/api/library") && response.request().postDataJSON()?.action === "create");
  await host.page.getByRole("button", { name: "Open table" }).click();
  const { table } = await (await createResult).json();
  const tableId = table.id;
  const path = `/api/library?table=${tableId}`;
  await host.page.getByRole("heading", { name: "Derivatives table" }).waitFor();
  assert.equal((await (await api(member, path)).json()).table, null);
  assert.equal((await command(visitor, { action: "join", tableId })).status(), 404);
  await host.page.getByLabel("Invite by username").fill(member.username);
  await host.page.getByRole("button", { name: "Send invitation" }).click();
  await host.page.getByText(`Invitation sent to @${member.username}.`, { exact: false }).waitFor();
  assert.match(await host.page.getByRole("link", { name: "Share in Messages" }).getAttribute("href"), /share=/);
  await member.page.goto(origin + "/notifications");
  await member.page.getByRole("link", { name: /invited you to study/ }).click();
  await member.page.getByRole("heading", { name: "Derivatives table" }).waitFor();
  await member.page.getByRole("button", { name: "Join table" }).click();
  await member.page.getByRole("button", { name: "Leave table" }).waitFor();
  await host.page.getByText("2 live connections", { exact: true }).waitFor();
  const observer = createClient(url, key, { accessToken: async () => visitor.access });
  await observer.realtime.setAuth(visitor.access);
  const joinedTable = (await (await api(host, path)).json()).table;
  assert.notEqual(joinedTable.presenceKey, table.presenceKey, "Membership changes rotate the presence topic.");
  const privateChannel = observer.channel(`moku:table:${joinedTable.presenceKey}`, { config: { private: true } });
  try {
    const status = await new Promise((resolve) => privateChannel.on("presence", { event: "sync" }, () => {}).subscribe(resolve, 7000));
    assert.equal(status, "CHANNEL_ERROR");
  } finally { await observer.removeChannel(privateChannel); observer.realtime.disconnect(); }
  assert.equal((await command(member, { action: "start", tableId, mode: "10/2", requestId: randomUUID() })).status(), 403);
  assert.equal((await api(member, "/api/workspace", "POST", { action: "subject", name: "Calculus", objective: "", color: "sage" })).status(), 200);
  await api(member, "/api/study", "POST", { action: "start", requestId: randomUUID(), mode: "7/3", topic: "Solo rehearsal" });
  const conflict = await command(host, { action: "start", tableId, mode: "10/2", requestId: randomUUID() });
  assert.equal(conflict.status(), 409);
  assert.equal((await conflict.json()).error.code, "ACTIVE_TIMER");
  const solo = (await study(member)).session;
  await api(member, "/api/study", "POST", { action: "end", sessionId: solo.id, revision: solo.revision });

  await host.page.getByLabel("Round length").selectOption("10/2");
  const started = host.page.waitForResponse((response) => response.url().endsWith("/api/library") && response.request().postDataJSON()?.action === "start");
  await host.page.getByRole("button", { name: "Start together" }).click();
  const startResponse = await started;
  assert.equal(startResponse.status(), 200);
  const startCommand = startResponse.request().postDataJSON();
  await member.page.getByText("Focus round", { exact: false }).waitFor();
  const [first, second] = await Promise.all([study(host), study(member)]);
  assert.equal(first.session.deadlineAt, second.session.deadlineAt);
  assert.equal(first.session.tableId, tableId);
  assert.equal(second.session.tableId, tableId);
  assert.ok(second.session.subjectId);
  assert.equal((await command(host, startCommand)).status(), 200);
  assert.equal((await api(member, "/api/study", "POST", { action: "pause", sessionId: second.session.id, revision: second.session.revision })).status(), 403);

  await host.context.setOffline(true);
  const now = Date.now();
  const focusEnd = new Date(now - 2000).toISOString();
  const breakEnd = new Date(now + 118_000).toISOString();
  assert.ifError((await admin.from("study_tables").update({ focus_ends_at: focusEnd, break_ends_at: breakEnd }).eq("id", tableId)).error);
  assert.ifError((await admin.from("study_sessions").update({ deadline_at: focusEnd }).eq("table_id", tableId)).error);
  for (let repetition = 0; repetition < 2; repetition++) {
    const current = await study(member);
    assert.equal(current.todaySeconds, 600);
    assert.equal(current.session.phase, "break");
  }
  await member.page.getByText("Your completed focus at this table", { exact: false }).filter({ hasText: "10m" }).waitFor();
  await host.context.setOffline(false);
  assert.equal((await study(host)).todaySeconds, 600);
  const rows = await admin.from("study_sessions").select("user_id,focus_completed_at").eq("table_id", tableId);
  assert.ifError(rows.error);
  assert.equal(rows.data.length, 2);
  assert.ok(rows.data.every((row) => row.focus_completed_at));
  await host.page.getByRole("button", { name: "Close table" }).waitFor();
  host.page.once("dialog", (dialog) => dialog.accept());
  const closed = host.page.waitForResponse((response) => response.url().endsWith("/api/library") && response.request().postDataJSON()?.action === "leave");
  await host.page.getByRole("button", { name: "Close table" }).click();
  assert.equal((await closed).status(), 200);
  await host.page.waitForFunction(() => [...document.querySelectorAll("button")].some((button) => button.textContent.trim() === "Create table" && !button.disabled));
  const createdScheduled = await command(host, { action: "create", tableId: randomUUID(), title: "Review at a scheduled time",
    subject: "Calculus", objective: "Review questions", visibility: "campus", capacity: 2, scheduledAt: new Date(Date.now() + 9 * 60_000).toISOString() });
  assert.equal(createdScheduled.status(), 200);
  const future = (await createdScheduled.json()).table;
  const seats = await Promise.all([member, visitor].map((person) => command(person, { action: "join", tableId: future.id })));
  assert.deepEqual(seats.map((response) => response.status()).sort(), [200, 409]);
  const early = await command(host, { action: "start", tableId: future.id, mode: "10/2", requestId: randomUUID() });
  assert.equal((await early.json()).error.code, "ROUND_SCHEDULED");
  await host.page.goto(origin + "/desk");
  await host.page.getByRole("link", { name: future.title }).waitFor();
  await member.page.goto(origin + "/progress");
  await member.page.getByText(/Practice the chain rule.*Shared table/).waitFor();
  assert.equal(await member.page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
  assert.deepEqual(browserErrors, []);
  console.log("PASS presence privacy, mutual invites, private Realtime, capacity, synchronized deadlines, offline host, exactly-once credit, and scheduled tables");
} finally {
  await browser.close();
  for (const id of accounts.reverse()) assert.ifError((await admin.auth.admin.deleteUser(id)).error);
}

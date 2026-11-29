import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { createServerClient } from "@supabase/ssr";
import { createClient } from "@supabase/supabase-js";
import { resolvePlaywright } from "./lib/config.mjs";
import { buildValidPng } from "./lib/client.mjs";

const origin = "http://localhost:3000";
const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
assert.equal(new URL(url).hostname, "uowunmtedxbjqlxnjxkm.supabase.co", "The rehearsal uses the isolated Moku project.");
const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
const authOptions = { auth: { persistSession: false, autoRefreshToken: false } };
const admin = createClient(url, process.env.SUPABASE_SECRET_KEY, authOptions);
const server = await fetch(origin + "/auth/login");
assert.equal(server.status, 200);
const browser = await resolvePlaywright().chromium.launch({ channel: "chrome" });
const fixtures = [];
const failures = [];
const tag = randomBytes(3).toString("hex");

async function fixture(label) {
  const username = `phase3_${label}_${tag}`;
  const email = `${username}@example.com`;
  const password = randomBytes(24).toString("base64url");
  const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  assert.ifError(error);
  const person = { id: data.user.id, username, email, password };
  fixtures.push(person);
  const saved = await admin.from("profiles").insert({ id: person.id, username, display_name: `Preview ${label}` });
  assert.ifError(saved.error);
  return person;
}

async function open(person, viewport) {
  const context = await browser.newContext({ viewport, reducedMotion: "reduce" });
  let cookies = [];
  const session = createServerClient(url, key, { cookies: { getAll: () => cookies, setAll: (items) => { cookies = items; } } });
  const credentials = await session.auth.signInWithPassword({ email: person.email, password: person.password });
  assert.ifError(credentials.error);
  await context.addCookies(cookies.filter(({ value }) => value).map(({ name, value }) => ({ name, value, url: origin, httpOnly: true })));
  const page = await context.newPage();
  page.on("pageerror", (error) => failures.push(error.message));
  page.on("response", (response) => { if (response.status() >= 500 && response.url().startsWith(origin)) failures.push(new URL(response.url()).pathname); });
  return { context, page };
}

async function api(context, path, method = "GET", data) {
  return context.request.fetch(origin + path, { method, data, headers: { origin } });
}

async function enable(page) {
  await page.goto(origin + "/inbox");
  await page.getByRole("button", { name: "Create recovery phrase" }).click();
  const phrase = await page.locator("output").innerText();
  await page.getByLabel("I have saved my recovery phrase").check();
  await page.getByRole("button", { name: "Enable Inbox" }).click();
  await page.getByRole("region", { name: "Conversations" }).waitFor();
  return phrase;
}

async function verify(page) {
  const code = await page.locator("output").innerText();
  await page.getByRole("button", { name: "The codes match" }).click();
  return code;
}

async function send(page, text) {
  const result = page.waitForResponse((response) => response.url().endsWith("/api/dm") && response.request().method() === "POST" && response.request().postDataJSON()?.action === "send");
  await page.getByLabel("Encrypted message").fill(text);
  await page.getByRole("button", { name: "Send", exact: true }).click();
  return result;
}

function encryptedBroadcast(frame) {
  const body = typeof frame === "string" ? JSON.parse(frame) : null;
  if (body) {
    const payload = Array.isArray(body) ? body[4] : body.payload;
    return payload?.event === "dm:changed" ? payload.payload?.message : undefined;
  }
  if (frame[0] !== 4 || frame[4] !== 1) return undefined;
  const start = 5 + frame[1];
  if (frame.subarray(start, start + frame[2]).toString() !== "dm:changed") return undefined;
  return JSON.parse(frame.subarray(start + frame[2] + frame[3]).toString()).message;
}

try {
  const first = await fixture("one");
  const second = await fixture("two");
  const observer = await fixture("observer");
  const a = await open(first, { width: 1440, height: 900 });
  const b = await open(second, { width: 390, height: 720 });
  const c = await open(observer, { width: 768, height: 900 });
  let reverseDelivery = false;
  const reordered = [];
  await b.page.routeWebSocket(/\/realtime\/v1\/websocket/, (clientSocket) => {
    const serverSocket = clientSocket.connectToServer();
    let deferred;
    serverSocket.onMessage((frame) => {
      const message = reverseDelivery ? encryptedBroadcast(frame) : null;
      if (!message || message.senderId !== first.id) { clientSocket.send(frame); return; }
      if (!deferred) {
        deferred = { frame, sequence: message.seq };
        return;
      }
      const earlier = deferred;
      deferred = undefined;
      reordered.push([message.seq, earlier.sequence]);
      clientSocket.send(frame);
      clientSocket.send(earlier.frame);
    });
  });
  const intruder = createClient(url, key, authOptions);
  const credentials = await intruder.auth.signInWithPassword({ email: observer.email, password: observer.password });
  assert.ifError(credentials.error);
  await intruder.realtime.setAuth(credentials.data.session.access_token);
  const privateChannel = intruder.channel(`moku:user:${first.id}`, { config: { private: true } });
  try {
    const status = await new Promise((resolve) => privateChannel
      .on("broadcast", { event: "*" }, () => {})
      .subscribe((event) => resolve(event), 7000));
    assert.equal(status, "CHANNEL_ERROR", "The observer cannot subscribe to a different student's activity");
  } finally {
    await intruder.removeChannel(privateChannel);
    intruder.realtime.disconnect();
  }
  await a.page.goto(origin + "/settings", { waitUntil: "networkidle" });
  await a.page.getByLabel("Appearance").selectOption("obsidian");
  await a.page.reload({ waitUntil: "networkidle" });
  assert.equal(await a.page.evaluate(() => getComputedStyle(document.body).backgroundColor), "rgb(0, 0, 0)");
  await b.page.goto(origin + "/profile", { waitUntil: "networkidle" });
  await b.page.getByRole("button", { name: "Edit profile" }).click();
  await b.page.locator(".moku-avatar-picker input").setInputFiles({ name: "preview.png", mimeType: "image/png", buffer: buildValidPng(44, 30) });
  const crop = b.page.getByRole("dialog", { name: "Crop profile photo" });
  await crop.getByRole("button", { name: "Rotate" }).click();
  await crop.getByLabel("Zoom", { exact: true }).press("ArrowRight");
  await crop.getByRole("button", { name: "Use photo" }).click();
  await b.page.getByText("Profile photo updated.").waitFor();
  console.log("PASS Obsidian persists after reload and the mobile avatar crop uploads");

  await b.page.goto(origin + "/u/" + first.username, { waitUntil: "networkidle" });
  await b.page.getByRole("button", { name: "Follow", exact: true }).click();
  await b.page.getByRole("button", { name: "Following", exact: true }).waitFor();
  const title = "Phase 3 question " + tag;
  await a.page.goto(origin + "/feed", { waitUntil: "networkidle" });
  await a.page.getByLabel("Post type").selectOption("question");
  await a.page.getByLabel("Write a post").fill(title);
  await a.page.getByLabel("Subject tags").fill("calculus");
  const created = a.page.waitForResponse((response) => response.url().endsWith("/api/feed") && response.request().method() === "POST");
  await a.page.getByRole("button", { name: "Post", exact: true }).click();
  const post = (await (await created).json()).post;
  assert.equal(post.postType, "question");
  const answer = await api(b.context, `/api/feed/${post.id}/comments`, "POST", { text: "A synthetic reply" });
  assert.equal(answer.status(), 201);
  const comment = (await answer.json()).comment;
  assert.equal((await api(a.context, `/api/feed/${post.id}/actions`, "PATCH", { action: "accept", commentId: comment.id })).status(), 200);
  assert.equal((await api(b.context, `/api/feed/${post.id}/actions`, "PATCH", { action: "bookmark", value: true })).status(), 200);
  await b.page.goto(origin + "/bookshelf", { waitUntil: "networkidle" });
  await b.page.getByRole("button", { name: "Saved posts" }).click();
  await b.page.getByRole("link", { name: title }).waitFor();
  const notices = await (await api(b.context, "/api/notifications")).json();
  assert.ok(notices.items.some((item) => item.kind === "accepted"));
  console.log("PASS Follow, typed post, accepted answer, saved post and durable notification");

  const recovery = await enable(a.page);
  await enable(b.page);
  await a.page.getByLabel("Member username").fill(second.username);
  await a.page.getByRole("button", { name: "Find member" }).click();
  await a.page.getByRole("button", { name: "Open", exact: true }).click();
  const aCode = await verify(a.page);
  const intro = "First encrypted introduction " + tag;
  const invitation = await send(a.page, intro);
  assert.equal(invitation.status(), 200);
  const envelope = invitation.request().postDataJSON().envelope;
  assert.notEqual(envelope.ciphertext, intro);
  const threadId = envelope.threadId;
  assert.equal((await api(c.context, `/api/dm?resource=messages&threadId=${threadId}`)).status(), 404);
  const pendingThreads = (await (await api(b.context, "/api/dm?resource=threads")).json()).threads;
  assert.equal(pendingThreads.find(({ id }) => id === threadId).unread, 1);
  await b.page.goto(origin + "/inbox?thread=" + threadId);
  assert.equal(await verify(b.page), aCode);
  await b.page.getByText(intro, { exact: true }).waitFor();
  await b.page.getByRole("button", { name: "Accept request" }).click();
  const reply = "Encrypted reply " + tag;
  assert.equal((await send(b.page, reply)).status(), 200);
  await a.page.getByText(reply, { exact: true }).waitFor();
  const replay = await api(a.context, "/api/dm", "POST", { action: "send", envelope });
  assert.equal(replay.status(), 200);
  assert.equal((await replay.json()).message.seq, (await invitation.json()).message.seq);

  await b.page.locator("[data-live=true][role=status]").waitFor({ state: "attached" });
  await api(b.context, "/api/dm", "POST", { action: "conversation", kind: "receipts", value: true, threadId });
  reverseDelivery = true;
  const olderMessage = "First by durable sequence " + tag;
  const newerMessage = "Second by durable sequence " + tag;
  assert.equal((await send(a.page, olderMessage)).status(), 200);
  assert.equal((await send(a.page, newerMessage)).status(), 200);
  await b.page.getByText(newerMessage, { exact: true }).waitFor();
  assert.deepEqual(await b.page.getByText(/by durable sequence/).allTextContents(), [olderMessage, newerMessage]);
  assert.ok(reordered.some(([higher, lower]) => higher === lower + 1), "A real encrypted broadcast arrived ahead of its predecessor");
  reverseDelivery = false;
  const received = await (await api(a.context, "/api/dm?resource=threads")).json();
  let read = received.threads.find(({ id }) => id === threadId).readSeq ?? 0;
  for (let attempt = 0; attempt < 5 && read < 4; attempt++) {
    const threads = await (await api(a.context, "/api/dm?resource=threads")).json();
    read = threads.threads.find(({ id }) => id === threadId).readSeq ?? 0;
  }
  assert.ok(read >= 4);

  await b.context.setOffline(true);
  const offline = "Catch-up after reconnect " + tag;
  assert.equal((await send(a.page, offline)).status(), 200);
  await b.context.setOffline(false);
  await b.page.getByText(offline, { exact: true }).waitFor({ timeout: 30_000 });
  const clean = await open(first, { width: 360, height: 640 });
  await clean.page.goto(origin + "/inbox?thread=" + threadId);
  await clean.page.getByLabel("Recovery phrase").fill(recovery);
  await clean.page.getByRole("button", { name: "Unlock Inbox" }).click();
  assert.equal(await verify(clean.page), aCode);
  await clean.page.getByText(reply, { exact: true }).waitFor();
  const stored = await admin.from("dm_messages").select("ciphertext").eq("thread_id", threadId);
  assert.ifError(stored.error);
  assert.ok(stored.data.length >= 3 && stored.data.every(({ ciphertext }) => !ciphertext.includes(tag)));
  assert.equal((await api(b.context, `/api/connections/${first.id}`, "PATCH", { action: "block", value: true })).status(), 200);
  assert.equal((await api(b.context, `/api/feed/${post.id}`)).status(), 404);
  assert.equal((await send(a.page, "Blocked fixture attempt")).status(), 403);
  assert.deepEqual(failures, []);
  console.log("PASS Encrypted requests, unread and optional read receipts, real out-of-order delivery, reconnect, device recovery, deduplication and blocking");
} finally {
  await browser.close();
  for (const person of fixtures) {
    const { data } = await admin.from("profiles").select("avatar_path,banner_path").eq("id", person.id).maybeSingle();
    if (data?.avatar_path) await admin.storage.from("moku-media").remove([data.avatar_path]);
    if (data?.banner_path) await admin.storage.from("moku-media").remove([data.banner_path]);
    const removal = await admin.auth.admin.deleteUser(person.id);
    assert.ifError(removal.error);
  }
}

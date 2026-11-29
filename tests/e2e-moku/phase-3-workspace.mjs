import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { createServerClient } from "@supabase/ssr";
import { createClient } from "@supabase/supabase-js";
import { resolvePlaywright } from "./lib/config.mjs";

const protectedUrl = process.env.MOKU_WORKSPACE_TEST_PREVIEW;
const origin = protectedUrl ? new URL(protectedUrl).origin : "http://localhost:3000";
if (protectedUrl) assert.match(origin, /^https:\/\/moku-study-in-sync-[a-z0-9]+-just-me-a519\.vercel\.app$/);
const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
assert.equal(new URL(url).hostname, "uowunmtedxbjqlxnjxkm.supabase.co", "Use the isolated Moku project.");
const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
const admin = createClient(url, process.env.SUPABASE_SECRET_KEY, { auth: { persistSession: false } });
const browser = await resolvePlaywright().chromium.launch({ channel: "chrome" });
const suffix = randomBytes(3).toString("hex");
const people = [];
const errors = [];

async function open(label, width) {
  const username = `workspace_${label}_${suffix}`;
  const email = `${username}@example.com`;
  const password = randomBytes(24).toString("base64url");
  const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  assert.ifError(error);
  const id = data.user.id;
  people.push(id);
  const profile = await admin.from("profiles").insert({ id, username, display_name: `Workspace ${label}` });
  assert.ifError(profile.error);
  let cookies = [];
  const client = createServerClient(url, key, { cookies: { getAll: () => cookies, setAll: (items) => { cookies = items; } } });
  assert.ifError((await client.auth.signInWithPassword({ email, password })).error);
  const context = await browser.newContext({ viewport: { width, height: 860 }, reducedMotion: "reduce" });
  await context.addCookies(cookies.filter(({ value }) => value).map(({ name, value }) => ({ name, value, url: origin, httpOnly: true })));
  const page = await context.newPage();
  if (protectedUrl) await page.goto(protectedUrl, { waitUntil: "domcontentloaded" });
  page.on("pageerror", (cause) => errors.push(cause.message));
  page.on("response", (response) => { if (response.status() >= 500 && response.url().startsWith(origin)) errors.push(new URL(response.url()).pathname); });
  return { page, context, id };
}

function api(person, path, data) {
  return person.context.request.fetch(origin + path, { method: data ? "POST" : "GET", data, headers: { origin } });
}

async function assertWidth(page) {
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, "No horizontal page overflow");
}

try {
  const author = await open("one", 1440);
  const observer = await open("two", 390);
  const { page } = author;
  await page.goto(origin + "/");
  await page.getByRole("heading", { name: "My Desk" }).waitFor();
  await page.getByRole("heading", { name: "Focus goals" }).waitFor();
  await assertWidth(page);
  await page.getByRole("link", { name: "Subjects", exact: true }).click();
  await page.getByRole("button", { name: "Add subject" }).click();
  await page.getByLabel("Subject name").fill("Calculus");
  await page.getByLabel("Study objective").fill("Apply the chain rule");
  await page.getByRole("button", { name: "Save subject" }).click();
  await page.getByRole("link", { name: /Calculus/ }).click();
  await page.getByRole("heading", { name: "Calculus" }).waitFor();
  await page.getByRole("button", { name: "Add task" }).click();
  await page.getByLabel("Task title").fill("Work on derivatives");
  await page.getByLabel("Due date").fill("2027-01-07");
  await page.getByLabel("Priority").selectOption("high");
  await page.getByRole("button", { name: "Save task" }).click();
  const task = page.locator(".moku-task-list > li", { hasText: "Work on derivatives" });
  await task.waitFor();
  await page.getByRole("button", { name: "Add task" }).click();
  await page.getByLabel("Task title").fill("Review examples");
  await page.getByRole("button", { name: "Save task" }).click();
  const second = page.locator(".moku-task-list > li", { hasText: "Review examples" });
  await second.getByText("Manage", { exact: true }).click();
  await second.getByRole("button", { name: "Move Review examples up" }).click();
  await page.waitForFunction(() => document.querySelector(".moku-task-list > li strong")?.textContent === "Review examples");

  const mine = await (await api(author, "/api/workspace")).json();
  const other = await (await api(observer, "/api/workspace")).json();
  const taskId = mine.tasks.find(({ title }) => title === "Work on derivatives").id;
  assert.equal(other.tasks.length, 0);
  assert.equal((await api(observer, "/api/workspace", { action: "complete", id: taskId, completed: true })).status(), 404);
  assert.equal((await api(observer, "/api/study", { action: "start", requestId: crypto.randomUUID(), mode: "7/3", taskId })).status(), 404);

  await task.getByRole("link", { name: "Focus" }).click();
  await page.getByText("Custom", { exact: true }).click();
  await page.getByLabel("Focus minutes").fill("7");
  await page.getByLabel("Break minutes").fill("3");
  await page.getByLabel("Environment").selectOption("obsidian");
  assert.equal(await page.locator(".moku-timer-panel").getAttribute("data-environment"), "obsidian");
  await page.getByRole("button", { name: "Zen mode" }).click();
  if (await page.evaluate(() => document.fullscreenEnabled)) {
    await page.waitForFunction(() => document.fullscreenElement?.classList.contains("moku-focus-page"));
    await page.getByRole("button", { name: "Exit Zen" }).click();
    await page.waitForFunction(() => document.fullscreenElement === null);
  } else {
    await page.keyboard.press("Escape");
  }
  await page.getByRole("button", { name: "Zen mode" }).waitFor();
  await page.getByRole("button", { name: "Ambient sound" }).click();
  await page.waitForFunction(() => document.querySelector(".moku-environment button")?.getAttribute("aria-pressed") === "true");
  await page.getByRole("button", { name: "Ambient sound" }).click();
  await page.getByRole("button", { name: "Start focusing" }).click();
  await page.getByRole("button", { name: "Pause", exact: true }).waitFor();
  const { session } = await (await api(author, "/api/study")).json();
  assert.equal(session.mode, "7/3");
  assert.equal(session.taskId, taskId);
  assert.equal(session.topic, "Work on derivatives");
  await page.reload();
  await page.getByRole("button", { name: "Pause", exact: true }).click();
  await page.getByRole("button", { name: "Resume", exact: true }).click();
  await page.getByRole("button", { name: "Pause", exact: true }).waitFor();

  const deadline = await admin.from("study_sessions").update({ deadline_at: new Date(Date.now() - 2000).toISOString() }).eq("id", session.id).eq("user_id", author.id);
  assert.ifError(deadline.error);
  await page.reload();
  await page.getByRole("link", { name: "Reflect on this session" }).click();
  await page.getByLabel("Session reflection").fill("Try another example before the exam");
  await page.getByRole("button", { name: "Save session reflection" }).click();
  await page.getByText("Session reflection saved.").waitFor();
  await page.getByRole("spinbutton", { name: "Daily minutes" }).fill("35");
  await page.getByRole("radio", { name: "Seedling" }).check();
  await page.getByRole("button", { name: "Save goals" }).click();
  await page.getByText("Goals saved.").waitFor();

  await page.getByRole("link", { name: "Bookshelf", exact: true }).click();
  await page.getByRole("button", { name: "Add item" }).click();
  await page.getByLabel("Item title").fill("Chain rule notes");
  await page.getByLabel("Notes", { exact: true }).fill("Differentiate the outer function first.");
  await page.getByRole("button", { name: "Save item" }).click();
  await page.getByLabel("Search notes and resources").fill("chain");
  await page.getByText("Chain rule notes", { exact: true }).waitFor();
  await page.reload();
  await page.getByText("Differentiate the outer function first.").waitFor();
  const after = await (await api(author, "/api/workspace")).json();
  assert.equal(after.stats.recent[0].reflection, "Try another example before the exam");
  assert.equal(after.stats.recent[0].seconds, 420);
  assert.equal(after.goals.daily_minutes, 35);

  await page.setViewportSize({ width: 390, height: 760 });
  await page.goto(origin + "/desk");
  await page.getByText("Seedling", { exact: true }).waitFor();
  const mobileTask = page.locator(".moku-task-list > li", { hasText: "Work on derivatives" });
  await mobileTask.getByRole("button", { name: "Complete Work on derivatives" }).click();
  await page.getByRole("button", { name: "Completed", exact: true }).click();
  await mobileTask.getByRole("button", { name: "Reopen Work on derivatives" }).waitFor();
  await assertWidth(page);
  assert.deepEqual(errors, []);
  console.log("PASS personal Desk, subjects, task ordering, owner checks, custom Focus, actual credit, reflections, goals, and Bookshelf on desktop and mobile");
} finally {
  await browser.close();
  for (const id of people.reverse()) {
    const removed = await admin.auth.admin.deleteUser(id);
    if (removed.error) console.error("Synthetic workspace fixture cleanup failed:", removed.error.message);
  }
}

import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { createServerClient } from "@supabase/ssr";
import { createClient } from "@supabase/supabase-js";
import axe from "axe-core";
import { resolvePlaywright } from "./lib/config.mjs";
import { assertNoHorizontalOverflow } from "./lib/assertions.mjs";

const origin = "http://localhost:3000";
const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
assert.equal(new URL(url).hostname, "uowunmtedxbjqlxnjxkm.supabase.co");
const admin = createClient(url, process.env.SUPABASE_SECRET_KEY, { auth: { persistSession: false } });
const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
const output = await mkdtemp(join(tmpdir(), "moku-phase3-layouts-"));
const browser = await resolvePlaywright().chromium.launch({ channel: "chrome" });
const pages = ["/", "/auth/login", "/desk", "/feed", "/focus", "/library", "/inbox", "/subjects", "/bookshelf", "/progress", "/profile", "/notifications", "/settings"];
const mobileOnly = process.argv.includes("--mobile");
const widths = mobileOnly ? [390] : [390, 1440, 320, 360, 768, 1024, 1920, 667];
const metrics = [];
const failures = [];
const accessibility = [];
const owners = [];

function ready(page, path) {
  switch (path) {
    case "/desk": return page.getByRole("heading", { name: "Tasks", exact: true }).waitFor();
    case "/focus": return page.getByText("Ready to focus", { exact: true }).waitFor();
    case "/library": return page.getByText("No study tables are open to you yet.").waitFor();
    case "/inbox": return page.getByRole("button", { name: "Create recovery phrase" }).waitFor();
    case "/subjects": return page.getByText("Add a subject to organize related tasks and study material.").waitFor();
    case "/bookshelf": return page.getByRole("heading", { name: "Notes and resources" }).waitFor();
    case "/progress": return page.getByRole("heading", { name: "Study calendar" }).waitFor();
    case "/notifications": return page.getByText("You’re caught up.").waitFor();
    case "/settings": return page.getByLabel("Who can see my status").waitFor();
    case "/feed": return page.getByText(/There are no posts in this view yet/).or(page.locator("article.moku-post").first()).first().waitFor();
  }
}

async function fixture() {
  const username = "layout_" + randomBytes(5).toString("hex");
  const email = username + "@example.com";
  const password = randomBytes(24).toString("base64url");
  const created = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  assert.ifError(created.error);
  const owner = created.data.user.id;
  owners.push(owner);
  assert.ifError((await admin.from("profiles").insert({ id: owner, username, display_name: "Layout rehearsal", study_tags: ["calculus"] })).error);
  assert.ifError((await admin.from("study_tasks").insert({ user_id: owner, title: "Review the chain rule", due_on: "2027-01-09", priority: "high" })).error);
  let cookies = [];
  const client = createServerClient(url, key, { cookies: { getAll: () => cookies, setAll: (items) => { cookies = items; } } });
  assert.ifError((await client.auth.signInWithPassword({ email, password })).error);
  return cookies.filter(({ value }) => value).map(({ name, value }) => ({ name, value, url: origin, httpOnly: true }));
}

try {
  for (const theme of ["light", "obsidian"]) {
    const context = await browser.newContext({ colorScheme: theme === "obsidian" ? "dark" : "light", reducedMotion: "reduce" });
    await context.addInitScript((appearance) => {
      localStorage.setItem("moku:appearance", appearance);
      window.phase3Metrics = { lcp: 0, cls: 0 };
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) window.phase3Metrics.lcp = entry.startTime;
      }).observe({ type: "largest-contentful-paint", buffered: true });
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) if (!entry.hadRecentInput) window.phase3Metrics.cls += entry.value;
      }).observe({ type: "layout-shift", buffered: true });
    }, theme);
    const page = await context.newPage();
    page.on("pageerror", (failure) => failures.push(failure.message));
    page.on("response", (response) => {
      if (response.url().startsWith(origin) && (response.status() === 429 || response.status() >= 500)) {
        failures.push(`${response.status()} ${new URL(response.url()).pathname}`);
      }
    });
    for (const width of widths) {
      const cookies = await fixture();
      await context.clearCookies();
      const height = width === 667 ? 340 : width === 320 ? 535 : width < 768 ? 745 : 900;
      await page.setViewportSize({ width, height });
      const capture = width === 390 || width === 1440;
      const targets = capture ? pages : ["/desk", "/focus", "/library", "/inbox", "/settings"];
      for (const path of targets) {
        if (path === "/") await context.clearCookies();
        if (path === "/desk") await context.addCookies(cookies);
        const response = await page.goto(origin + path);
        assert.equal(response.status(), 200, path);
        await page.locator("h1").first().waitFor();
        try { await ready(page, path); }
        catch (error) { throw new Error(`${theme} ${width} ${path} failed to become ready${failures.length ? `: ${failures.join(", ")}` : ""}`, { cause: error }); }
        assert.equal(await page.locator("html").getAttribute("data-theme"), theme, path);
        await assertNoHorizontalOverflow(page, `${theme} ${width} ${path}`);
        if (capture) {
          await page.evaluate(async () => {
            await document.fonts.ready;
            await Promise.all([...document.querySelectorAll("img")].filter((img) => img.loading !== "lazy").map((img) => img.decode().catch(() => {})));
          });
          await page.screenshot({ path: join(output, `${theme}-${width}-${path.slice(1).replaceAll("/", "-") || "landing"}.png`), animations: "disabled" });
          const reading = await page.evaluate(() => window.phase3Metrics);
          metrics.push({ theme, width, path, ...reading });
          if (width === 390 && ["/auth/login", "/desk", "/feed", "/focus", "/library", "/inbox", "/settings"].includes(path)) {
            await page.evaluate(axe.source);
            const violations = await page.evaluate(async () => {
              const result = await window.axe.run({ runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"] } });
              return result.violations.map(({ id, nodes }) => ({ id, targets: nodes.map(({ target }) => target.join(" ")) }));
            });
            accessibility.push({ theme, path, violations });
          }
        }
      }
    }
    await page.setViewportSize({ width: 390, height: 690 });
    await page.goto(origin + "/desk");
    await page.keyboard.press("Tab");
    assert.ok(await page.evaluate(() => document.activeElement.matches(":focus-visible")));
    await context.close();
    // Both themes use the same IP on the isolated build. Let its read window reset.
    if (theme === "light" && !mobileOnly) await wait(60_000);
  }
  await writeFile(join(output, "chrome-lab-metrics.json"), JSON.stringify(metrics, null, 2));
  await writeFile(join(output, "axe-wcag.json"), JSON.stringify(accessibility, null, 2));
  assert.deepEqual(failures, []);
  assert.deepEqual(accessibility.filter(({ violations }) => violations.length), []);
  console.log(`PASS layout, appearance and Axe checks at ${widths.length} viewport sizes. Captures and lab metrics: ${output}`);
} finally {
  await browser.close();
  for (const id of owners) assert.ifError((await admin.auth.admin.deleteUser(id)).error);
}

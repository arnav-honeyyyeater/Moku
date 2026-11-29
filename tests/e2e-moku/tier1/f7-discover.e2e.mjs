import { CleanupRegistry } from "../lib/cleanup.mjs";
import { assert, assertEqual, assertIncludes, assertNoHorizontalOverflow, assertReducedMotion, skipTest } from "../lib/assertions.mjs";

export const tests = [
  {
    id: "T1-F7-01",
    tier: 1,
    feature: 7,
    name: "Running focus ranked first in Studying now",
    async run(ctx) {
      const cleanup = new CleanupRegistry();
      cleanup.trackActiveStudySession(ctx.client, "A");

      const judgeA = await ctx.client.ensureJudge("A");
      const ctxA = await ctx.client.newJudgeContext("A");
      const ctxB = await ctx.client.newJudgeContext("B");
      try {
        await cleanup.optIntoPublicFocus(ctx.client, "A");
        const pageB = await ctx.client.newPage(ctxB);
        await pageB.goto(`${ctx.baseUrl}/discover`, { waitUntil: "networkidle" });

        const pageA = await ctx.client.newPage(ctxA);
        await pageA.goto(`${ctx.baseUrl}/focus`, { waitUntil: "networkidle" });
        await pageA.locator("#moku-topic").fill("Compilers");
        await pageA.getByRole("button", { name: "Start focusing" }).click();
        await pageA.locator(".moku-live", { hasText: "Live" }).waitFor();

        const liveCard = pageB.locator(
          `section[aria-labelledby='moku-live-title'] li.moku-discover-card--live:has(a[href='/u/${judgeA.profile.username}'])`,
        );
        await liveCard.waitFor({ timeout: 15_000 });
        assertIncludes((await liveCard.textContent()) || "", "Compilers", "live topic displayed");
        assert(await liveCard.locator(".moku-live-countdown").isVisible(), "live countdown visible");
        assert(
          await pageB.locator("section[aria-labelledby='moku-live-title']", { hasText: /live/ }).isVisible(),
          "live counter visible",
        );

        await pageB.getByRole("button", { name: "Desks" }).click();
        const occupied = pageB.getByRole("list", { name: "Study desks" }).locator("li[data-occupied]", { hasText: "Compilers" });
        await occupied.waitFor();
        assertIncludes((await occupied.getByRole("link").getAttribute("href")) || "", judgeA.profile.username, "Desk links to the live user's profile");

        await pageA.getByRole("button", { name: "Pause" }).click();
        await pageA.locator(".moku-phase", { hasText: "Paused" }).waitFor();
        await occupied.waitFor({ state: "detached", timeout: 15_000 });
        await pageB.getByRole("button", { name: "List", exact: true }).click();
        await liveCard.waitFor({ state: "detached", timeout: 15_000 });
      } finally {
        await ctxA.close();
        await ctxB.close();
        const errs = await cleanup.runAll();
        if (errs.length) throw new Error(errs.join("; "));
      }
    },
  },
  {
    id: "T1-F7-02",
    tier: 1,
    feature: 7,
    name: "Recent completions ranked above older/idle members",
    async run(ctx) {
      if (!ctx.dbHelper.isAvailable()) {
        skipTest("SKIPPED_REQUIRES_TIME_HELPER", "Requires --allow-db-time-helper to seed deterministic completion order");
      }
      const cleanup = new CleanupRegistry();
      try {
        const judgeA = await ctx.client.ensureJudge("A");
        const judgeB = await ctx.client.ensureJudge("B");

        const older = await ctx.dbHelper.insertSyntheticCompletedSession(judgeB.userId, {
          completedAtIso: new Date(Date.now() - 120_000).toISOString(),
        });
        cleanup.trackSyntheticSession(ctx.dbHelper, older.id);

        const newer = await ctx.dbHelper.insertSyntheticCompletedSession(judgeA.userId, {
          completedAtIso: new Date(Date.now() - 5_000).toISOString(),
        });
        cleanup.trackSyntheticSession(ctx.dbHelper, newer.id);

        const res = await ctx.client.apiAs("C", "/api/discover");
        assertEqual(res.status, 200, "GET /api/discover");
        const usernames = res.data.items.map((item) => item.profile.username);
        const idxA = usernames.indexOf(judgeA.profile.username);
        const idxB = usernames.indexOf(judgeB.profile.username);
        assert(idxA !== -1 && idxB !== -1, "Both A and B must appear in discover");
        assert(idxA < idxB, `Expected recent completer A (${idxA}) ranked before B (${idxB})`);
      } finally {
        const errs = await cleanup.runAll();
        if (errs.length) throw new Error(errs.join("; "));
      }
    },
  },
  {
    id: "T1-F7-03",
    tier: 1,
    feature: 7,
    name: "Debounced search by username, display name & study tag (>=2 chars)",
    async run(ctx) {
      const cleanup = new CleanupRegistry();
      let context;
      try {
        const snapB = await ctx.client.refreshJudgeProfile("B");
        assert(snapB, "JUDGE_B profile required");
        cleanup.trackProfileSnapshot(ctx.client, "B", snapB);

        const uniqueTag = `dist_${ctx.runId.slice(0, 6)}`;
        const patchRes = await ctx.client.apiAs("B", "/api/profile", {
          method: "PATCH",
          jsonBody: {
            displayName: snapB.displayName,
            username: snapB.username,
            bio: snapB.bio ?? "",
            studyTags: [uniqueTag],
          },
        });
        assertEqual(patchRes.status, 200, "Set unique study tag on B");

        context = await ctx.client.newJudgeContext("A");
        const page = await ctx.client.newPage(context);
        await page.goto(`${ctx.baseUrl}/discover`, { waitUntil: "networkidle" });
        const input = page.locator("#moku-discover-query");

        for (const term of [snapB.username.slice(0, 4), snapB.displayName.slice(0, 4), uniqueTag.slice(0, 6)]) {
          const [searchRes] = await Promise.all([
            page.waitForResponse((r) => r.url().includes("/api/discover?q=") && r.request().method() === "GET"),
            input.fill(term),
          ]);
          assertEqual(searchRes.status(), 200, `search ${term} status`);
          await page.locator(`li.moku-discover-card a[href='/u/${snapB.username}']`).first().waitFor();
        }
      } finally {
        if (context) await context.close().catch(() => {});
        const errs = await cleanup.runAll();
        if (errs.length) throw new Error(errs.join("; "));
      }
    },
  },
  {
    id: "T1-F7-04",
    tier: 1,
    feature: 7,
    name: "Clear search button restores full directory & focuses input",
    async run(ctx) {
      const judgeB = await ctx.client.ensureJudge("B");
      const context = await ctx.client.newJudgeContext("A");
      try {
        const page = await ctx.client.newPage(context);
        await page.goto(`${ctx.baseUrl}/discover`, { waitUntil: "networkidle" });

        const input = page.locator("#moku-discover-query");
        await input.fill("zz_no_match_999");
        await page.locator("p.moku-empty", { hasText: "No people match" }).waitFor();

        await page.getByRole("button", { name: "Clear search" }).click();
        assertEqual(await input.inputValue(), "", "search input cleared");

        const focusedId = await page.evaluate(() => document.activeElement?.id);
        assertEqual(focusedId, "moku-discover-query", "focus returned to search input");
        await page.locator(`li.moku-discover-card a[href='/u/${judgeB.profile.username}']`).first().waitFor();
      } finally {
        await context.close();
      }
    },
  },
  {
    id: "T1-F7-05",
    tier: 1,
    feature: 7,
    name: "Mobile 320px/390px layout & prefers-reduced-motion",
    async run(ctx) {
      const context = await ctx.client.newJudgeContext("A", {
        viewport: { width: 320, height: 720 },
        reducedMotion: "reduce",
      });
      try {
        const page = await ctx.client.newPage(context);
        for (const route of ["/discover", "/feed", "/focus", "/profile"]) {
          await page.goto(`${ctx.baseUrl}${route}`, { waitUntil: "networkidle" });
          await assertNoHorizontalOverflow(page, `${route} at 320px`);
          await assertReducedMotion(page, "a, button");
        }

        await page.setViewportSize({ width: 390, height: 850 });
        await page.goto(`${ctx.baseUrl}/discover`, { waitUntil: "networkidle" });
        await assertNoHorizontalOverflow(page, "/discover at 390px");

        await page.keyboard.press("Tab");
        const activeTag = await page.evaluate(() => document.activeElement?.tagName || "");
        assert(["A", "BUTTON", "INPUT"].includes(activeTag), `Expected keyboard Tab to focus interactive element, got ${activeTag}`);
      } finally {
        await context.close();
      }
    },
  },
];

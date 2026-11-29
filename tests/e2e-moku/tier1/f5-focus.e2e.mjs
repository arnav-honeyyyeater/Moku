import { CleanupRegistry } from "../lib/cleanup.mjs";
import { assert, assertEqual, assertIncludes, assertMatch, skipTest } from "../lib/assertions.mjs";

export const tests = [
  {
    id: "T1-F5-01",
    tier: 1,
    feature: 5,
    name: "Start 25/5 and 50/10 sessions with optional topic",
    async run(ctx) {
      const cleanup = new CleanupRegistry();
      cleanup.trackActiveStudySession(ctx.client, "A");

      const context = await ctx.client.newJudgeContext("A");
      try {
        const page = await ctx.client.newPage(context);
        await page.goto(`${ctx.baseUrl}/focus`, { waitUntil: "networkidle" });

        await page.locator("label.moku-mode").filter({ has: page.locator("input[value='50/10']") }).click();
        await page.locator("#moku-topic").fill("Linear Algebra");

        const [start50] = await Promise.all([
          page.waitForResponse((r) => r.url().endsWith("/api/study") && r.request().method() === "POST"),
          page.getByRole("button", { name: "Start focusing" }).click(),
        ]);
        assertEqual(start50.status(), 200, "POST /api/study start 50/10");
        const s50 = (await start50.json()).session;
        assertEqual(s50.mode, "50/10", "50/10 mode");
        assertEqual(s50.phase, "focus", "focus phase");
        assertEqual(s50.status, "running", "running status");

        await page.locator(".moku-live", { hasText: "Live" }).waitFor();
        const timerText = (await page.locator("span.moku-countdown[role='timer']").textContent()) || "";
        assertMatch(timerText.trim(), /^(49|50):\d{2}$/, "50/10 countdown");

        await page.getByRole("button", { name: "End session" }).click();
        await page.locator(".moku-phase", { hasText: "Ready to focus" }).waitFor();

        await page.locator("label.moku-mode").filter({ has: page.locator("input[value='25/5']") }).click();
        await page.locator("#moku-topic").fill("");

        const [start25] = await Promise.all([
          page.waitForResponse((r) => r.url().endsWith("/api/study") && r.request().method() === "POST"),
          page.getByRole("button", { name: "Start focusing" }).click(),
        ]);
        assertEqual(start25.status(), 200, "POST /api/study start 25/5");
        const s25 = (await start25.json()).session;
        assertEqual(s25.mode, "25/5", "25/5 mode");
        assertEqual(s25.topic, "Focus session", "blank topic defaults to Focus session");

        await page.getByRole("button", { name: "End session" }).click();
        await page.locator(".moku-phase", { hasText: "Ready to focus" }).waitFor();
      } finally {
        await context.close();
        const errs = await cleanup.runAll();
        if (errs.length) throw new Error(errs.join("; "));
      }
    },
  },
  {
    id: "T1-F5-02",
    tier: 1,
    feature: 5,
    name: "Pause, resume & reload state persistence",
    async run(ctx) {
      const cleanup = new CleanupRegistry();
      cleanup.trackActiveStudySession(ctx.client, "A");

      const context = await ctx.client.newJudgeContext("A");
      try {
        const page = await ctx.client.newPage(context);
        await page.goto(`${ctx.baseUrl}/focus`, { waitUntil: "networkidle" });
        await page.locator("#moku-topic").fill(`Pause test [e2e:${ctx.runId}]`);
        await page.getByRole("button", { name: "Start focusing" }).click();
        await page.getByRole("button", { name: "Pause" }).waitFor();

        const [pauseRes] = await Promise.all([
          page.waitForResponse((r) => r.url().endsWith("/api/study") && r.request().method() === "POST"),
          page.getByRole("button", { name: "Pause" }).click(),
        ]);
        assertEqual(pauseRes.status(), 200, "pause status");
        const pausedState = await pauseRes.json();
        assertEqual(pausedState.session.status, "paused", "paused status");
        assert(pausedState.session.remainingMs > 0, "remainingMs > 0");
        await page.locator(".moku-phase", { hasText: "Paused" }).waitFor();

        await page.setViewportSize({ width: 390, height: 844 });
        await page.getByRole("navigation", { name: "Main navigation" }).getByRole("link", { name: "Feed", exact: true }).click();
        await page.waitForURL("**/feed");
        const dockTimer = page.locator(".moku-mobile-session");
        await dockTimer.waitFor();
        assertIncludes((await dockTimer.textContent()) || "", "Focus paused", "Paused session follows navigation");
        const pausedTime = await dockTimer.getByRole("timer").textContent();
        await page.reload({ waitUntil: "networkidle" });
        await dockTimer.waitFor();
        assertEqual(await dockTimer.getByRole("timer").textContent(), pausedTime, "Paused time survives a refresh");
        await dockTimer.click();
        await page.waitForURL("**/focus");
        await page.reload({ waitUntil: "networkidle" });
        await page.locator(".moku-phase", { hasText: "Paused" }).waitFor();

        const [resumeRes] = await Promise.all([
          page.waitForResponse((r) => r.url().endsWith("/api/study") && r.request().method() === "POST"),
          page.getByRole("button", { name: "Resume" }).click(),
        ]);
        assertEqual(resumeRes.status(), 200, "resume status");
        const resumedState = await resumeRes.json();
        assertEqual(resumedState.session.status, "running", "resumed running status");
        assert(Boolean(resumedState.session.deadlineAt), "deadlineAt set on resume");
      } finally {
        await context.close();
        const errs = await cleanup.runAll();
        if (errs.length) throw new Error(errs.join("; "));
      }
    },
  },
  {
    id: "T1-F5-03",
    tier: 1,
    feature: 5,
    name: "End focus early cancels without crediting hours",
    async run(ctx) {
      const cleanup = new CleanupRegistry();
      cleanup.trackActiveStudySession(ctx.client, "A");

      const beforeRes = await ctx.client.apiAs("A", "/api/study");
      assertEqual(beforeRes.status, 200, "initial GET /api/study");
      const beforeSeconds = beforeRes.data.todaySeconds;

      const context = await ctx.client.newJudgeContext("A");
      try {
        const page = await ctx.client.newPage(context);
        await page.goto(`${ctx.baseUrl}/focus`, { waitUntil: "networkidle" });
        await page.getByRole("button", { name: "Start focusing" }).click();
        await page.getByRole("button", { name: "End session" }).waitFor();

        const [endRes] = await Promise.all([
          page.waitForResponse((r) => r.url().endsWith("/api/study") && r.request().method() === "POST"),
          page.getByRole("button", { name: "End session" }).click(),
        ]);
        assertEqual(endRes.status(), 200, "end session early status");
        const endJson = await endRes.json();
        assertEqual(endJson.session, null, "session cleared");
        assertEqual(endJson.todaySeconds, beforeSeconds, "early cancel credits 0 seconds");
      } finally {
        await context.close();
        const errs = await cleanup.runAll();
        if (errs.length) throw new Error(errs.join("; "));
      }
    },
  },
  {
    id: "T1-F5-04",
    tier: 1,
    feature: 5,
    name: "Focus deadline transition to private break & full block credit",
    async run(ctx) {
      if (!ctx.dbHelper.isAvailable()) {
        skipTest("SKIPPED_REQUIRES_TIME_HELPER", "Requires --allow-db-time-helper to advance focus deadline");
      }
      const cleanup = new CleanupRegistry();
      cleanup.trackActiveStudySession(ctx.client, "A");

      const judgeA = await ctx.client.ensureJudge("A");
      const beforeRes = await ctx.client.apiAs("A", "/api/study");
      const beforeSeconds = beforeRes.data.todaySeconds;

      const contextA = await ctx.client.newJudgeContext("A");
      const contextB = await ctx.client.newJudgeContext("B");
      try {
        const pageA = await ctx.client.newPage(contextA);
        await pageA.goto(`${ctx.baseUrl}/focus`, { waitUntil: "networkidle" });
        await pageA.locator("#moku-topic").fill(`Break transition [e2e:${ctx.runId}]`);

        const [startRes] = await Promise.all([
          pageA.waitForResponse((r) => r.url().endsWith("/api/study") && r.request().method() === "POST"),
          pageA.getByRole("button", { name: "Start focusing" }).click(),
        ]);
        const sessionId = (await startRes.json()).session.id;
        cleanup.trackSyntheticSession(ctx.dbHelper, sessionId);

        await ctx.dbHelper.backdateRunningSessionDeadline(sessionId, 3);
        const afterRes = await ctx.client.apiAs("A", "/api/study");
        await pageA.reload({ waitUntil: "networkidle" });
        await pageA.locator(".moku-phase", { hasText: "Rest time" }).waitFor();

        assertEqual(afterRes.data.session?.phase, "break", "session transitioned to break");
        assertEqual(afterRes.data.session?.status, "running", "break is running");
        assertEqual(afterRes.data.todaySeconds, beforeSeconds + 1500, "full 25m block credited");
        const history = await ctx.client.apiAs("A", "/api/study/history");
        assertEqual(history.status, 200, "GET /api/study/history");
        assertEqual(history.data.days.length, 7, "History contains seven days");
        assertEqual(history.data.days.at(-1).seconds, afterRes.data.todaySeconds, "History matches today's credited time");
        assert(history.data.recent.some((row) => row.topic.startsWith("Break transition")), "Owner can read the completed block");
        const peerHistory = await ctx.client.apiAs("B", "/api/study/history");
        assert(!peerHistory.data.recent.some((row) => row.topic.startsWith("Break transition")), "Peer cannot read the owner's history");

        const pageB = await ctx.client.newPage(contextB);
        await pageB.goto(`${ctx.baseUrl}/discover`, { waitUntil: "networkidle" });
        const liveNames = await pageB.locator("section[aria-labelledby='moku-live-title'] li.moku-discover-card--live").allTextContents();
        assert(!liveNames.some((t) => t.includes(`@${judgeA.profile.username}`)), "Break must remain private (excluded from Studying now)");
      } finally {
        await contextA.close();
        await contextB.close();
        const errs = await cleanup.runAll();
        if (errs.length) throw new Error(errs.join("; "));
      }
    },
  },
  {
    id: "T1-F5-05",
    tier: 1,
    feature: 5,
    name: "Two-browser Realtime sync & closed-tab reconcile",
    async run(ctx) {
      if (!ctx.dbHelper.isAvailable()) {
        skipTest("SKIPPED_REQUIRES_TIME_HELPER", "Requires --allow-db-time-helper for closed-tab completion reconcile");
      }
      const cleanup = new CleanupRegistry();
      cleanup.trackActiveStudySession(ctx.client, "A");

      const beforeRes = await ctx.client.apiAs("A", "/api/study");
      const beforeSeconds = beforeRes.data.todaySeconds;

      const ctx1 = await ctx.client.newJudgeContext("A");
      const ctx2 = await ctx.client.newJudgeContext("A");
      let sessionId = null;
      try {
        const page1 = await ctx.client.newPage(ctx1);
        const page2 = await ctx.client.newPage(ctx2);

        await page1.goto(`${ctx.baseUrl}/focus`, { waitUntil: "networkidle" });
        await page2.goto(`${ctx.baseUrl}/focus`, { waitUntil: "networkidle" });
        await page2.locator(".moku-phase", { hasText: "Ready to focus" }).waitFor();

        const [startRes] = await Promise.all([
          page1.waitForResponse((r) => r.url().endsWith("/api/study") && r.request().method() === "POST"),
          page1.getByRole("button", { name: "Start focusing" }).click(),
        ]);
        sessionId = (await startRes.json()).session.id;
        cleanup.trackSyntheticSession(ctx.dbHelper, sessionId);

        // Browser 2 updates via Realtime broadcast or fallback poll without manual reload
        await page2.locator(".moku-phase", { hasText: "Focus time" }).waitFor({ timeout: 15_000 });
        await ctx1.close();
        await ctx2.close();

        // Fast-forward deadline while all tabs are closed, then reopen fresh tab
        await ctx.dbHelper.backdateRunningSessionDeadline(sessionId, 4);
        const ctx3 = await ctx.client.newJudgeContext("A");
        try {
          const page3 = await ctx.client.newPage(ctx3);
          await page3.goto(`${ctx.baseUrl}/focus`, { waitUntil: "networkidle" });
          await page3.locator(".moku-phase", { hasText: "Rest time" }).waitFor();
          const todayText = (await page3.locator(".moku-today-value").textContent()) || "";
          assertIncludes(todayText, "m", "today value rendered after reconcile");
          const check = await ctx.client.apiAs("A", "/api/study");
          assertEqual(check.data.todaySeconds, beforeSeconds + 1500, "closed-tab reconcile credited 25m");
        } finally {
          await ctx3.close();
        }
      } finally {
        await ctx1.close().catch(() => {});
        await ctx2.close().catch(() => {});
        const errs = await cleanup.runAll();
        if (errs.length) throw new Error(errs.join("; "));
      }
    },
  },
];

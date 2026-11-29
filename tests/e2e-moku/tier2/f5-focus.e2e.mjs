import { randomUUID } from "node:crypto";
import { CleanupRegistry } from "../lib/cleanup.mjs";
import { assert, assertEqual, skipTest } from "../lib/assertions.mjs";

export const tests = [
  {
    id: "T2-F5-01",
    tier: 2,
    feature: 5,
    name: "One open session per user & retry-safe requestId",
    async run(ctx) {
      const cleanup = new CleanupRegistry();
      cleanup.trackActiveStudySession(ctx.client, "A");

      try {
        const reqId = randomUUID();
        const s1 = await ctx.client.apiAs("A", "/api/study", {
          method: "POST",
          jsonBody: { action: "start", mode: "25/5", topic: "Retry safe", requestId: reqId },
        });
        assertEqual(s1.status, 200, "Initial start");

        const retrySame = await ctx.client.apiAs("A", "/api/study", {
          method: "POST",
          jsonBody: { action: "start", mode: "25/5", topic: "Retry safe", requestId: reqId },
        });
        assertEqual(retrySame.status, 200, "Retry start with same requestId is idempotent");
        assertEqual(retrySame.data.session.id, s1.data.session.id, "Same session returned");

        const dupNew = await ctx.client.apiAs("A", "/api/study", {
          method: "POST",
          jsonBody: { action: "start", mode: "25/5", topic: "Second", requestId: randomUUID() },
        });
        assertEqual(dupNew.status, 409, "Second start with different requestId returns 409");
        assertEqual(dupNew.data?.error?.code, "TIMER_CHANGED", "TIMER_CHANGED");
      } finally {
        const errs = await cleanup.runAll();
        if (errs.length) throw new Error(errs.join("; "));
      }
    },
  },
  {
    id: "T2-F5-02",
    tier: 2,
    feature: 5,
    name: "Stale revision conflict across 2 tabs",
    async run(ctx) {
      const cleanup = new CleanupRegistry();
      cleanup.trackActiveStudySession(ctx.client, "A");

      let ctx1;
      let ctx2;
      try {
        ctx1 = await ctx.client.newJudgeContext("A");
        ctx2 = await ctx.client.newJudgeContext("A");
        const page1 = await ctx.client.newPage(ctx1);
        const page2 = await ctx.client.newPage(ctx2);

        await page1.goto(`${ctx.baseUrl}/focus`, { waitUntil: "networkidle" });
        await page1.getByRole("button", { name: "Start focusing" }).click();
        await page1.getByRole("button", { name: "Pause" }).waitFor();

        await page2.goto(`${ctx.baseUrl}/focus`, { waitUntil: "networkidle" });
        await page2.getByRole("button", { name: "Pause" }).waitFor();

        // Keep page2 on stale revision=1 by blocking background GET refreshes until page2 sends its genuine stale POST
        const stateBefore = (await ctx.client.apiAs("A", "/api/study")).data.session;
        assertEqual(stateBefore.revision, 1, "Initial revision is 1");

        let holdBackgroundReads = true;
        await page2.route("**/api/study", async (route) => {
          const req = route.request();
          if (req.method() === "GET" && holdBackgroundReads) {
            await route.abort("failed");
            return;
          }
          if (req.method() === "POST") {
            holdBackgroundReads = false;
          }
          await route.continue();
        });

        await page1.getByRole("button", { name: "Pause" }).click();
        await page1.locator(".moku-phase", { hasText: "Paused" }).waitFor();

        const [staleReq, staleRes] = await Promise.all([
          page2.waitForRequest((r) => r.url().endsWith("/api/study") && r.method() === "POST"),
          page2.waitForResponse((r) => r.url().endsWith("/api/study") && r.request().method() === "POST"),
          page2.getByRole("button", { name: "Pause" }).click(),
        ]);
        assertEqual(staleReq.postDataJSON().revision, 1, "Tab 2 genuinely sent stale revision 1");
        assertEqual(staleRes.status(), 409, "Stale revision returns 409");
        await page2.locator(".moku-timer-error", { hasText: "The timer changed. It has been refreshed." }).waitFor();
        await page2.locator(".moku-phase", { hasText: "Paused" }).waitFor();
        await page2.unroute("**/api/study");
      } finally {
        if (ctx1) await ctx1.close().catch(() => {});
        if (ctx2) await ctx2.close().catch(() => {});
        const errs = await cleanup.runAll();
        if (errs.length) throw new Error(errs.join("; "));
      }
    },
  },
  {
    id: "T2-F5-03",
    tier: 2,
    feature: 5,
    name: "Topic > 80 chars & invalid mode",
    async run(ctx) {
      const cleanup = new CleanupRegistry();
      cleanup.trackActiveStudySession(ctx.client, "A");

      try {
        const badPayloads = [
          { action: "start", mode: "25/5", topic: "x".repeat(81), requestId: randomUUID() },
          { action: "start", mode: "121/15", topic: "Valid", requestId: randomUUID() },
          { action: "start", mode: "25/5", topic: "Valid", requestId: "bad-uuid" },
        ];
        for (const payload of badPayloads) {
          const res = await ctx.client.apiAs("A", "/api/study", { method: "POST", jsonBody: payload });
          assertEqual(res.status, 400, "Invalid study start rejected 400");
          assertEqual(res.data?.error?.code, "INVALID_INPUT", "INVALID_INPUT");
        }

        const okRes = await ctx.client.apiAs("A", "/api/study", {
          method: "POST",
          jsonBody: { action: "start", mode: "25/5", topic: "x".repeat(80), requestId: randomUUID() },
        });
        assertEqual(okRes.status, 200, "Exact 80-char topic accepted 200");
      } finally {
        const errs = await cleanup.runAll();
        if (errs.length) throw new Error(errs.join("; "));
      }
    },
  },
  {
    id: "T2-F5-04",
    tier: 2,
    feature: 5,
    name: "Invalid state transition (pause while paused / resume while running)",
    async run(ctx) {
      const cleanup = new CleanupRegistry();
      cleanup.trackActiveStudySession(ctx.client, "A");

      try {
        const startRes = await ctx.client.apiAs("A", "/api/study", {
          method: "POST",
          jsonBody: { action: "start", mode: "25/5", topic: "State guard", requestId: randomUUID() },
        });
        const s1 = startRes.data.session;

        const resumeRunning = await ctx.client.apiAs("A", "/api/study", {
          method: "POST",
          jsonBody: { action: "resume", sessionId: s1.id, revision: s1.revision },
        });
        assertEqual(resumeRunning.status, 409, "Resume while running returns 409");
        assertEqual(resumeRunning.data?.error?.code, "TIMER_CHANGED", "TIMER_CHANGED");
        assertEqual(resumeRunning.data.session.revision, s1.revision, "Revision uncorrupted");

        const pauseOk = await ctx.client.apiAs("A", "/api/study", {
          method: "POST",
          jsonBody: { action: "pause", sessionId: s1.id, revision: s1.revision },
        });
        const s2 = pauseOk.data.session;

        const pausePaused = await ctx.client.apiAs("A", "/api/study", {
          method: "POST",
          jsonBody: { action: "pause", sessionId: s2.id, revision: s2.revision },
        });
        assertEqual(pausePaused.status, 409, "Pause while paused returns 409");
        assertEqual(pausePaused.data.session.revision, s2.revision, "Paused revision uncorrupted");
      } finally {
        const errs = await cleanup.runAll();
        if (errs.length) throw new Error(errs.join("; "));
      }
    },
  },
  {
    id: "T2-F5-05",
    tier: 2,
    feature: 5,
    name: "Midnight IST late-reconcile attribution",
    async run(ctx) {
      if (!ctx.dbHelper.isAvailable()) {
        skipTest("SKIPPED_REQUIRES_TIME_HELPER", "Requires --allow-db-time-helper to test IST midnight boundary");
      }
      const cleanup = new CleanupRegistry();
      try {
        cleanup.trackActiveStudySession(ctx.client, "C");

        const before = (await ctx.client.apiAs("C", "/api/study")).data;
        const beforeTodaySeconds = before.todaySeconds;

        // Compute yesterday 23:59:30 IST = yesterday 18:29:30Z
        const now = new Date();
        const istNow = new Date(now.getTime() + 330 * 60_000);
        istNow.setUTCDate(istNow.getUTCDate() - 1);
        istNow.setUTCHours(23, 59, 30, 0);
        const yesterdayDeadlineUtc = new Date(istNow.getTime() - 330 * 60_000);
        const expectedYesterdayIst = istNow.toISOString().slice(0, 10);

        const startRes = await ctx.client.apiAs("C", "/api/study", {
          method: "POST",
          jsonBody: { action: "start", mode: "25/5", topic: "IST midnight", requestId: randomUUID() },
        });
        assertEqual(startRes.status, 200, "Start session for midnight IST test");
        const sessionId = startRes.data.session.id;
        cleanup.trackSyntheticSession(ctx.dbHelper, sessionId);

        await ctx.dbHelper.setRunningSessionDeadlineExact(sessionId, yesterdayDeadlineUtc.toISOString());

        const after = await ctx.client.apiAs("C", "/api/study");
        assertEqual(after.status, 200, "Reconcile GET /api/study");
        assertEqual(after.data.todaySeconds, beforeTodaySeconds, "Previous IST day deadline must NOT credit todaySeconds");

        const rows = await ctx.dbHelper.getStudySessionsForUser((await ctx.client.ensureJudge("C")).userId);
        const row = rows.find((r) => r.id === sessionId);
        assert(row, "Reconciled session row found");
        assertEqual(row.focus_ist_date, expectedYesterdayIst, "focus_ist_date attributed to yesterday IST date");
      } finally {
        const errs = await cleanup.runAll();
        if (errs.length) throw new Error(errs.join("; "));
      }
    },
  },
];

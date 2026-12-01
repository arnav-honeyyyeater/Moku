import { CleanupRegistry, trackTodayStudyCard } from "../lib/cleanup.mjs";
import { buildValidPng, ensureInboxReady, openAndVerifyThread } from "../lib/client.mjs";
import {
  assert,
  assertDesktopComposerWithinViewport,
  assertEqual,
  assertIncludes,
  assertNoHorizontalOverflow,
  assertNoPlaintextLeak,
  assertReducedMotion,
  skipTest,
} from "../lib/assertions.mjs";

async function runInboxGate(ctx, page, judgeKey) {
  try {
    return await ensureInboxReady(ctx, page, judgeKey);
  } catch (error) {
    if (error && typeof error === "object" && "skipReason" in error && error.skipReason) {
      skipTest(error.skipReason, error.message);
    }
    throw error;
  }
}

export const tests = [
  {
    id: "T4-01",
    tier: 4,
    feature: 5,
    name: "Official plan.md 2-Browser Judging Flow",
    async run(ctx) {
      if (!ctx.dbHelper.isAvailable()) {
        skipTest("SKIPPED_REQUIRES_TIME_HELPER", "Requires --allow-db-time-helper to fast-forward judging focus block");
      }
      const cleanup = new CleanupRegistry();
      let ctxA;
      let ctxB;
      try {
        cleanup.trackActiveStudySession(ctx.client, "A");
        await cleanup.optIntoPublicFocus(ctx.client, "A");

        const judgeA = await ctx.client.ensureJudge("A");
        const judgeB = await ctx.client.ensureJudge("B");
        const study0 = await ctx.client.apiAs("A", "/api/study");
        const istDate = study0.data.istDate;
        await trackTodayStudyCard(ctx, cleanup, "A", istDate);

        ctxA = await ctx.client.newJudgeContext("A");
        ctxB = await ctx.client.newJudgeContext("B");
        const pageA = await ctx.client.newPage(ctxA);
        const pageB = await ctx.client.newPage(ctxB);

        // 1-2. Judge A starts live 25/5 focus session; Judge B watches on Discover
        await Promise.all([
          pageA.waitForResponse((response) => new URL(response.url()).pathname === "/api/study" && response.ok()),
          pageA.goto(`${ctx.baseUrl}/focus`, { waitUntil: "domcontentloaded" }),
        ]);
        await Promise.all([
          pageB.waitForResponse((response) => new URL(response.url()).pathname === "/api/discover" && response.ok()),
          pageB.goto(`${ctx.baseUrl}/discover`, { waitUntil: "domcontentloaded" }),
        ]);

        await pageA.locator("#moku-topic").fill("Algorithms revision");
        const [startRes] = await Promise.all([
          pageA.waitForResponse((r) => r.url().endsWith("/api/study") && r.request().method() === "POST"),
          pageA.getByRole("button", { name: "Start focusing" }).click(),
        ]);
        const sessionId = (await startRes.json()).session.id;
        cleanup.trackSyntheticSession(ctx.dbHelper, sessionId);

        const liveCard = pageB.locator(
          `section[aria-labelledby='moku-live-title'] li.moku-discover-card--live:has(a[href='/u/${judgeA.profile.username}'])`,
        );
        await liveCard.waitFor({ timeout: 15_000 });
        assertIncludes((await liveCard.textContent()) || "", "Algorithms revision", "Topic in Discover live");

        // 3. Complete block -> private break -> hidden from Discover
        await ctx.dbHelper.backdateRunningSessionDeadline(sessionId, 3);
        await pageA.reload({ waitUntil: "domcontentloaded" });
        await pageA.locator(".moku-phase", { hasText: "Rest time" }).waitFor();

        await Promise.all([
          pageB.waitForResponse((response) => new URL(response.url()).pathname === "/api/discover" && response.ok()),
          pageB.reload({ waitUntil: "domcontentloaded" }),
        ]);
        await pageB.getByRole("heading", { name: "Studying now" }).waitFor();
        assertEqual(await liveCard.count(), 0, "Break is private");

        // 4. Share Today's Hours Card & check Feed/NotesRow
        const cardLabel = `Algorithms block [e2e:${ctx.runId}]`;
        await pageA.locator("form.moku-daily-form input").fill(cardLabel);
        const [cardRes] = await Promise.all([
          pageA.waitForResponse((r) => r.url().endsWith("/api/study/card") && r.request().method() === "POST"),
          pageA.locator("form.moku-daily-form button[type='submit']").click(),
        ]);
        const cardId = (await cardRes.json()).post.id;

        await pageA.goto(`${ctx.baseUrl}/feed`, { waitUntil: "domcontentloaded" });
        await pageA.locator(`article.moku-post:has(a[href='/posts/${cardId}'])`).first().waitFor();
        await pageA.locator("ul.moku-note-strip li.moku-note-item", { hasText: "You" }).first().waitFor();

        // 5. Browser B sees card, NotesRow, Discover, hearts & comments
        await pageB.goto(`${ctx.baseUrl}/feed`, { waitUntil: "domcontentloaded" });
        const cardB = pageB.locator(`article.moku-post:has(a[href='/posts/${cardId}'])`).first();
        await cardB.waitFor();
        await pageB.locator("ul.moku-note-strip li.moku-note-item", { hasText: judgeA.profile.displayName }).first().waitFor();

        const heartBtn = cardB.locator("button[aria-pressed]").first();
        const wasHearted = (await heartBtn.getAttribute("aria-pressed")) === "true";
        if (!wasHearted) {
          const [putHeart] = await Promise.all([
            pageB.waitForResponse((r) => r.url().endsWith(`/api/feed/${cardId}/heart`) && r.request().method() === "PUT"),
            heartBtn.click(),
          ]);
          assertEqual(putHeart.status(), 200, "PUT heart on study card");
          assertEqual(await heartBtn.getAttribute("aria-pressed"), "true", "Study card hearted");
          cleanup.trackHeart(ctx.client, "B", cardId);
        } else {
          const [delHeart] = await Promise.all([
            pageB.waitForResponse((r) => r.url().endsWith(`/api/feed/${cardId}/heart`) && r.request().method() === "DELETE"),
            heartBtn.click(),
          ]);
          assertEqual(delHeart.status(), 200, "DELETE pre-existing heart on study card");
          assertEqual(await heartBtn.getAttribute("aria-pressed"), "false", "Study card unhearted");
          const [putHeart] = await Promise.all([
            pageB.waitForResponse((r) => r.url().endsWith(`/api/feed/${cardId}/heart`) && r.request().method() === "PUT"),
            heartBtn.click(),
          ]);
          assertEqual(putHeart.status(), 200, "Re-heart study card");
          assertEqual(await heartBtn.getAttribute("aria-pressed"), "true", "Study card re-hearted");
        }
        await cardB.getByRole("button", { name: /^Comments,/ }).click();
        await cardB.locator(".moku-comment-form input").fill(`Synced nicely [e2e:${ctx.runId}]`);
        const [cRes] = await Promise.all([
          pageB.waitForResponse((r) => r.url().endsWith(`/api/feed/${cardId}/comments`) && r.request().method() === "POST"),
          cardB.getByRole("button", { name: "Reply" }).click(),
        ]);
        cleanup.trackComment(ctx.client, "B", cardId, (await cRes.json()).comment.id);

        // 6. Encrypted Inbox exchange if DM_ENABLED=true
        if (ctx.dmEnabled) {
          await runInboxGate(ctx, pageA, "A");
          await runInboxGate(ctx, pageB, "B");
          const { convo: convoA } = await openAndVerifyThread(pageA, judgeB.profile.username);
          const { convo: convoB } = await openAndVerifyThread(pageB, judgeA.profile.username);

          const dmText1 = `Judging ping [e2e:${ctx.runId}]`;
          const dmText2 = `Judging pong [e2e:${ctx.runId}]`;
          await convoA.locator("#encrypted-message").fill(dmText1);
          await convoA.getByRole("button", { name: "Send" }).click();
          await convoB.locator("ol[aria-label='Messages'] li", { hasText: dmText1 }).waitFor({ timeout: 15_000 });

          await convoB.locator("#encrypted-message").fill(dmText2);
          await convoB.getByRole("button", { name: "Send" }).click();
          await convoA.locator("ol[aria-label='Messages'] li", { hasText: dmText2 }).waitFor({ timeout: 15_000 });

          assertNoPlaintextLeak(ctx.monitor, [dmText1, dmText2]);
        }
      } finally {
        if (ctxA) await ctxA.close().catch(() => {});
        if (ctxB) await ctxB.close().catch(() => {});
        const errs = await cleanup.runAll();
        if (errs.length) throw new Error(errs.join("; "));
      }
    },
  },
  {
    id: "T4-02",
    tier: 4,
    feature: 4,
    name: "Evening Deep-Work & Single-Card Refresh (mobile 390x850)",
    async run(ctx) {
      if (!ctx.dbHelper.isAvailable()) {
        skipTest("SKIPPED_REQUIRES_TIME_HELPER", "Requires --allow-db-time-helper to complete 25/5 + 50/10 blocks");
      }
      const cleanup = new CleanupRegistry();
      let ctxA;
      try {
        const judgeA = await ctx.client.ensureJudge("A");
        const study0 = await ctx.client.apiAs("A", "/api/study");
        const baseSeconds = study0.data.todaySeconds;
        const istDate = study0.data.istDate;
        await trackTodayStudyCard(ctx, cleanup, "A", istDate);
        const prevNote = (await ctx.client.apiAs("A", "/api/notes")).data.items.find((i) => i.author.id === judgeA.userId);
        cleanup.trackNote(ctx.client, "A", prevNote);

        const s1 = await ctx.dbHelper.insertSyntheticCompletedSession(judgeA.userId, { mode: "25/5" });
        cleanup.trackSyntheticSession(ctx.dbHelper, s1.id);

        ctxA = await ctx.client.newJudgeContext("A", { viewport: { width: 390, height: 850 } });
        const pageA = await ctx.client.newPage(ctxA);
        await pageA.goto(`${ctx.baseUrl}/feed`, { waitUntil: "networkidle" });
        await assertNoHorizontalOverflow(pageA, "T4-02 /feed 390x850");

        await pageA.locator("section.moku-notes button", { hasText: /Add note|Edit note/ }).click();
        await pageA.locator("#moku-note-text").fill(`Graph DP ${ctx.runId.slice(0, 6)}`);
        await pageA.getByRole("button", { name: "Save note" }).click();
        await pageA.locator("section.moku-notes [role='status']", { hasText: "Note saved." }).waitFor();

        const card1Res = await ctx.client.apiAs("A", "/api/study/card", { method: "POST", jsonBody: { label: "Evening" } });
        const card1 = card1Res.data.post;

        const beforeHeart = await ctx.client.apiAs("B", `/api/feed/${card1.id}`);
        assertEqual(beforeHeart.status, 200, "GET card as B before heart");
        const wasHearted = Boolean(beforeHeart.data?.post?.hearted);
        const heartRes = await ctx.client.apiAs("B", `/api/feed/${card1.id}/heart`, { method: "PUT" });
        assertEqual(heartRes.status, 200, "B hearts card");
        if (!wasHearted) {
          cleanup.trackHeart(ctx.client, "B", card1.id);
        }
        const commRes = await ctx.client.apiAs("B", `/api/feed/${card1.id}/comments`, {
          method: "POST",
          jsonBody: { text: `Evening boost [e2e:${ctx.runId}]` },
        });
        cleanup.trackComment(ctx.client, "B", card1.id, commRes.data.comment.id);

        // Post study desk photo
        await pageA.locator("#moku-post-text").fill(`Desk setup [e2e:${ctx.runId}]`);
        await pageA.locator("#moku-composer input[type='file']").setInputFiles({
          name: "desk.png",
          mimeType: "image/png",
          buffer: buildValidPng(32, 24),
        });
        const [photoRes] = await Promise.all([
          pageA.waitForResponse((r) => r.url().endsWith("/api/feed") && r.request().method() === "POST"),
          pageA.locator("#moku-composer button[type='submit']").click(),
        ]);
        const photoPostId = (await photoRes.json()).post.id;
        cleanup.trackPost(ctx.client, "A", photoPostId);

        // Complete 50/10 block and refresh card
        const s2 = await ctx.dbHelper.insertSyntheticCompletedSession(judgeA.userId, { mode: "50/10" });
        cleanup.trackSyntheticSession(ctx.dbHelper, s2.id);

        await pageA.goto(`${ctx.baseUrl}/focus`, { waitUntil: "networkidle" });
        await assertNoHorizontalOverflow(pageA, "T4-02 /focus 390x850");
        const [refreshRes] = await Promise.all([
          pageA.waitForResponse((r) => r.url().endsWith("/api/study/card") && r.request().method() === "POST"),
          pageA.locator("form.moku-daily-form button[type='submit']").click(),
        ]);
        const refreshed = (await refreshRes.json()).post;
        assertEqual(refreshed.id, card1.id, "Single card updated in place");
        assertEqual(refreshed.studySeconds, baseSeconds + 4500, "25m + 50m = +4500s credited");
        assert(refreshed.heartCount >= 1 && refreshed.commentCount >= 1, "Hearts and comments preserved");

        const feedIds = (await ctx.client.apiAs("A", "/api/feed?limit=50")).data.items.map((i) => i.id);
        assert(feedIds.indexOf(photoPostId) < feedIds.indexOf(refreshed.id), "Refreshed card stays below photo post");
      } finally {
        if (ctxA) await ctxA.close().catch(() => {});
        const errs = await cleanup.runAll();
        if (errs.length) throw new Error(errs.join("; "));
      }
    },
  },
  {
    id: "T4-03",
    tier: 4,
    feature: 5,
    name: "Interrupted Session, Tab Close & Stale Tab Recovery",
    async run(ctx) {
      if (!ctx.dbHelper.isAvailable()) {
        skipTest("SKIPPED_REQUIRES_TIME_HELPER", "Requires --allow-db-time-helper for closed-tab completion");
      }
      const cleanup = new CleanupRegistry();
      let ctx1;
      let ctx2;
      let sessionId = null;

      try {
        cleanup.trackActiveStudySession(ctx.client, "A");
        const beforeSeconds = (await ctx.client.apiAs("A", "/api/study")).data.todaySeconds;

        ctx1 = await ctx.client.newJudgeContext("A");
        ctx2 = await ctx.client.newJudgeContext("A");
        const page1 = await ctx.client.newPage(ctx1);
        const page2 = await ctx.client.newPage(ctx2);

        await page1.goto(`${ctx.baseUrl}/focus`, { waitUntil: "networkidle" });
        const [startRes] = await Promise.all([
          page1.waitForResponse((r) => r.url().endsWith("/api/study") && r.request().method() === "POST"),
          page1.getByRole("button", { name: "Start focusing" }).click(),
        ]);
        sessionId = (await startRes.json()).session.id;
        cleanup.trackSyntheticSession(ctx.dbHelper, sessionId);

        await page2.goto(`${ctx.baseUrl}/focus`, { waitUntil: "networkidle" });
        await page2.getByRole("button", { name: "Pause" }).waitFor();

        // Keep page2 on stale revision=1 by blocking background GET refreshes until page2 sends its genuine stale POST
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
        await page2.locator(".moku-timer-error", { hasText: "The timer changed" }).waitFor();
        await page2.locator(".moku-phase", { hasText: "Paused" }).waitFor();
        await page2.unroute("**/api/study");

        await page2.getByRole("button", { name: "Resume" }).click();
        await page2.locator(".moku-phase", { hasText: "Focus time" }).waitFor();
        await ctx1.close();
        await ctx2.close();

        await ctx.dbHelper.backdateRunningSessionDeadline(sessionId, 4);
        const ctx3 = await ctx.client.newJudgeContext("A");
        try {
          const page3 = await ctx.client.newPage(ctx3);
          await page3.goto(`${ctx.baseUrl}/focus`, { waitUntil: "networkidle" });
          await page3.locator(".moku-phase", { hasText: "Rest time" }).waitFor();
          const afterSeconds = (await ctx.client.apiAs("A", "/api/study")).data.todaySeconds;
          assertEqual(afterSeconds, beforeSeconds + 1500, "Closed-tab reconcile credited 25m");
        } finally {
          await ctx3.close();
        }
      } finally {
        if (ctx1) await ctx1.close().catch(() => {});
        if (ctx2) await ctx2.close().catch(() => {});
        const errs = await cleanup.runAll();
        if (errs.length) throw new Error(errs.join("; "));
      }
    },
  },
  {
    id: "T4-04",
    tier: 4,
    feature: 2,
    name: "New Student Onboarding, Profile Polish & Community Discovery",
    async run(ctx) {
      if (!ctx.dbHelper.isAvailable()) {
        skipTest("SKIPPED_REQUIRES_TIME_HELPER", "Requires --allow-db-time-helper to reset & restore JUDGE_C profile");
      }
      const cleanup = new CleanupRegistry();
      let context;
      try {
        const judgeA = await ctx.client.ensureJudge("A");
        const judgeC = await ctx.client.ensureJudge("C");
        const origC = await ctx.dbHelper.getProfileRow(judgeC.userId);
        const origDm = await ctx.dbHelper.getDmIdentityRow(judgeC.userId);
        // LIFO: register dm_identity last-to-run, then profile restore, then unconditional avatar deletion
        if (origDm) {
          cleanup.register("restore JUDGE_C dm_identity", async () => {
            const currentDm = await ctx.dbHelper.getDmIdentityRow(judgeC.userId);
            if (!currentDm) {
              await ctx.dbHelper.insertDmIdentityRow(origDm);
            }
          });
        }
        if (origC) {
          cleanup.register("restore JUDGE_C profile row", async () => {
            await ctx.dbHelper.upsertProfileRow(origC);
          });
        }
        cleanup.trackAvatar(ctx.client, "C", false);

        context = await ctx.client.newJudgeContext("C");
        await ctx.dbHelper.deleteProfileRow(judgeC.userId);
        const page = await ctx.client.newPage(context);
        await page.goto(`${ctx.baseUrl}/feed`, { waitUntil: "networkidle" });
        await page.waitForURL("**/onboarding");

        const uname = origC?.username || `student_${ctx.runId.slice(0, 6)}`;
        await page.getByLabel("Display name").fill("New Student C");
        await page.getByLabel("Username").fill(uname);
        await page.getByRole("button", { name: "Continue" }).click();
        await page.getByLabel("Study tags").fill("Rust, Compilers, ML");
        await page.getByRole("button", { name: "Continue" }).click();
        await page.getByRole("button", { name: "See the tour" }).click();
        await page.getByRole("button", { name: "Skip tour" }).click();
        await page.waitForURL(/\/focus\?mode=/);

        await page.goto(`${ctx.baseUrl}/profile`, { waitUntil: "networkidle" });
        await page.getByRole("button", { name: "Edit profile" }).click();
        await page.locator("section.moku-profile-editor .moku-avatar-picker input[type='file']").setInputFiles({
          name: "student.png", mimeType: "image/png", buffer: buildValidPng(24, 24),
        });
        const [avRes] = await Promise.all([
          page.waitForResponse((r) => r.url().endsWith("/api/profile/avatar") && r.request().method() === "POST"),
          page.getByRole("button", { name: "Use photo" }).click(),
        ]);
        assertEqual(avRes.status(), 200, "Student avatar uploaded");

        await page.goto(`${ctx.baseUrl}/feed`, { waitUntil: "networkidle" });
        await page.locator("#moku-post-text").fill(`Hello Moku [e2e:${ctx.runId}]`);
        await page.locator("#moku-composer input[type='file']").setInputFiles({
          name: "first-post.png",
          mimeType: "image/png",
          buffer: buildValidPng(24, 24),
        });
        const [postRes] = await Promise.all([
          page.waitForResponse((r) => r.url().endsWith("/api/feed") && r.request().method() === "POST"),
          page.locator("#moku-composer button[type='submit']").click(),
        ]);
        cleanup.trackPost(ctx.client, "C", (await postRes.json()).post.id);

        await page.goto(`${ctx.baseUrl}/discover`, { waitUntil: "networkidle" });
        await page.locator("#moku-discover-query").fill(judgeA.profile.username);
        await page.locator(`li.moku-discover-card a[href='/u/${judgeA.profile.username}']`).first().click();
        await page.waitForURL(`**/u/${judgeA.profile.username}`);
      } finally {
        if (context) await context.close().catch(() => {});
        const errs = await cleanup.runAll();
        if (errs.length) throw new Error(errs.join("; "));
      }
    },
  },
  {
    id: "T4-05",
    tier: 4,
    feature: 9,
    name: "Encrypted Inbox Device Migration & Adversarial Resistance",
    async run(ctx) {
      if (!ctx.dmEnabled) skipTest("SKIPPED_DM_DISABLED", "DM_ENABLED=false");

      const judgeB = await ctx.client.ensureJudge("B");
      const msgText = `Migration verify [e2e:${ctx.runId}]`;
      let phraseA = "";

      const ctxA1 = await ctx.client.newJudgeContext("A");
      const ctxB = await ctx.client.newJudgeContext("B");
      try {
        const pageA1 = await ctx.client.newPage(ctxA1);
        const pageB = await ctx.client.newPage(ctxB);
        ({ phrase: phraseA } = await runInboxGate(ctx, pageA1, "A"));
        await runInboxGate(ctx, pageB, "B");

        const { convo } = await openAndVerifyThread(pageA1, judgeB.profile.username);
        await convo.locator("#encrypted-message").fill(msgText);
        await convo.getByRole("button", { name: "Send" }).click();
        await convo.locator("ol[aria-label='Messages'] li", { hasText: msgText }).waitFor({ timeout: 10_000 });
      } finally {
        await ctxA1.close();
        await ctxB.close();
      }

      // Outsider C denied
      const threadsRes = await ctx.client.apiAs("A", "/api/dm?resource=threads");
      const threadAB = threadsRes.data.threads.find((t) => t.peer.id === judgeB.userId);
      const outsiderRes = await ctx.client.apiAs("C", `/api/dm?resource=messages&threadId=${threadAB.id}`);
      assertEqual(outsiderRes.status, 404, "Outsider C denied thread access");

      // Fresh browser migration: wrong phrase rejected -> correct phrase restores -> tamper handled -> 1440x900 fit
      const freshCtx = await ctx.client.newJudgeContext("A", { viewport: { width: 1440, height: 900 } });
      try {
        const page = await ctx.client.newPage(freshCtx);
        await page.goto(`${ctx.baseUrl}/inbox`, { waitUntil: "networkidle" });
        await page.locator("h2#dm-gate-title", { hasText: "Unlock your Inbox" }).waitFor();

        const wrong = phraseA.startsWith("AAAA")
          ? "BBBB-BBBB-BBBB-BBBB-BBBB-BBBB-BBBB-BBBB"
          : "AAAA-AAAA-AAAA-AAAA-AAAA-AAAA-AAAA-AAAA";
        await page.getByLabel("Recovery phrase").fill(wrong);
        await page.getByRole("button", { name: "Unlock Inbox" }).click();
        await page.locator("section[aria-labelledby='dm-gate-title'] [role='alert']").waitFor();

        await page.getByLabel("Recovery phrase").fill(phraseA);
        await page.getByRole("button", { name: "Unlock Inbox" }).click();
        await page.locator("section[aria-label='Conversations'] h2", { hasText: "Messages" }).waitFor({ timeout: 20_000 });

        const { convo } = await openAndVerifyThread(page, judgeB.profile.username);
        await convo.locator("ol[aria-label='Messages'] li", { hasText: msgText }).waitFor({ timeout: 10_000 });
        await assertDesktopComposerWithinViewport(page, "T4-05 1440x900");
        assertNoPlaintextLeak(ctx.monitor, [msgText, phraseA]);
      } finally {
        await freshCtx.close();
      }
    },
  },
  {
    id: "T4-06",
    tier: 4,
    feature: 7,
    name: "Mobile 320px Accessibility & Reduced-Motion Full Walk",
    async run(ctx) {
      const cleanup = new CleanupRegistry();
      let context;
      try {
        const postRes = await ctx.client.apiAs("A", "/api/feed", {
          method: "POST",
          jsonBody: { text: `Mobile walk post [e2e:${ctx.runId}]` },
        });
        const postId = postRes.data.post.id;
        cleanup.trackPost(ctx.client, "A", postId);

        context = await ctx.client.newJudgeContext("A", {
          viewport: { width: 320, height: 720 },
          reducedMotion: "reduce",
        });
        const page = await ctx.client.newPage(context);
        const navRoutes = [
          ["/desk", "/desk"],
          ["/feed", "/feed"],
          ["/focus", "/focus"],
          ["/library", "/library"],
        ];
        if (ctx.dmEnabled) navRoutes.push(["/inbox", "/inbox"]);

        for (const [route, navHref] of navRoutes) {
          await page.goto(`${ctx.baseUrl}${route}`, { waitUntil: "networkidle" });
          await assertNoHorizontalOverflow(page, `T4-06 ${route} 320px`);
          await assertReducedMotion(page, "a, button");

          const activeNav = page.locator(`nav.moku-mobile-nav a[href='${navHref}']`);
          assertEqual(await activeNav.getAttribute("aria-current"), "page", `Mobile nav active state on ${route}`);

          await page.keyboard.press("Tab");
          const focused = await page.evaluate(() => ({
            cls: document.activeElement?.className || "",
            href: document.activeElement?.getAttribute("href") || "",
          }));
          assert(focused.cls.includes("moku-skip") || focused.href === "#moku-main", "First Tab hits Skip to content link");
        }

        await page.goto(`${ctx.baseUrl}/profile`, { waitUntil: "networkidle" });
        await assertNoHorizontalOverflow(page, "T4-06 /profile 320px");
        await page.goto(`${ctx.baseUrl}/posts/${encodeURIComponent(postId)}`, { waitUntil: "networkidle" });
        await assertNoHorizontalOverflow(page, "T4-06 /posts/[id] 320px");
      } finally {
        if (context) await context.close().catch(() => {});
        const errs = await cleanup.runAll();
        if (errs.length) throw new Error(errs.join("; "));
      }
    },
  },
];

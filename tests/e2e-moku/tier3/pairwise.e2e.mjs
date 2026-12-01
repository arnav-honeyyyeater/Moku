import { randomUUID } from "node:crypto";
import { CleanupRegistry, trackTodayStudyCard } from "../lib/cleanup.mjs";
import { buildValidPng, ensureInboxReady, openAndVerifyThread, rawHttp } from "../lib/client.mjs";
import { assert, assertEqual, assertIncludes, skipTest } from "../lib/assertions.mjs";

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
    id: "T3-01",
    tier: 3,
    feature: 1,
    name: "Auth + Onboarding + Protected Shell guard & completion",
    async run(ctx) {
      if (!ctx.dbHelper.isAvailable()) {
        skipTest("SKIPPED_REQUIRES_TIME_HELPER", "Requires --allow-db-time-helper to reset & restore JUDGE_C profile");
      }
      const cleanup = new CleanupRegistry();
      let context;
      try {
        const judgeC = await ctx.client.ensureJudge("C");
        const origRow = await ctx.dbHelper.getProfileRow(judgeC.userId);
        const origDm = await ctx.dbHelper.getDmIdentityRow(judgeC.userId);
        if (origDm) {
          cleanup.register("restore JUDGE_C dm_identity", async () => {
            const currentDm = await ctx.dbHelper.getDmIdentityRow(judgeC.userId);
            if (!currentDm) {
              await ctx.dbHelper.insertDmIdentityRow(origDm);
            }
          });
        }
        if (origRow) {
          cleanup.register("restore JUDGE_C profile row", async () => {
            await ctx.dbHelper.upsertProfileRow(origRow);
          });
        }

        context = await ctx.client.newJudgeContext("C");
        await ctx.dbHelper.deleteProfileRow(judgeC.userId);
        const page = await ctx.client.newPage(context);

        for (const route of ["/feed", "/focus", "/discover", "/profile"]) {
          await page.goto(`${ctx.baseUrl}${route}`, { waitUntil: "networkidle" });
          await page.waitForURL("**/onboarding");
        }

        const displayName = "Onboarded C";
        const username = origRow?.username || `judge_c_${ctx.runId.slice(0, 5)}`;
        await page.getByLabel("Display name").fill(displayName);
        await page.getByLabel("Username").fill(username);
        await page.getByRole("button", { name: "Continue" }).click();
        await page.getByRole("button", { name: "Continue" }).click();
        await page.getByRole("button", { name: "See the tour" }).click();
        await page.getByRole("button", { name: "Skip tour" }).click();
        await page.waitForURL(/\/focus\?mode=/);

        const sidebarPerson = (await page.locator(".moku-sidebar-person").textContent()) || "";
        assertIncludes(sidebarPerson, displayName, "Sidebar populated with AppProfile");
        await page.goto(`${ctx.baseUrl}/focus`, { waitUntil: "networkidle" });
        assert(page.url().includes("/focus"), "Unlocked /focus route");
      } finally {
        if (context) await context.close().catch(() => {});
        const errs = await cleanup.runAll();
        if (errs.length) throw new Error(errs.join("; "));
      }
    },
  },
  {
    id: "T3-02",
    tier: 3,
    feature: 5,
    name: "Focus Timer + Discover (Realtime) live vs private break",
    async run(ctx) {
      if (!ctx.dbHelper.isAvailable()) {
        skipTest("SKIPPED_REQUIRES_TIME_HELPER", "Requires --allow-db-time-helper to transition focus to break");
      }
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
        await pageA.locator("#moku-topic").fill("Graph Theory");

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
        assertIncludes((await liveCard.textContent()) || "", "Graph Theory", "topic visible in Studying now");

        await ctx.dbHelper.backdateRunningSessionDeadline(sessionId, 3);
        await pageA.reload({ waitUntil: "networkidle" });
        await pageA.locator(".moku-phase", { hasText: "Rest time" }).waitFor();

        await pageB.reload({ waitUntil: "networkidle" });
        assertEqual(await liveCard.count(), 0, "Private break disappears from Studying now");
      } finally {
        await ctxA.close();
        await ctxB.close();
        const errs = await cleanup.runAll();
        if (errs.length) throw new Error(errs.join("; "));
      }
    },
  },
  {
    id: "T3-03",
    tier: 3,
    feature: 6,
    name: "Focus Timer + Notes Row completion credits hours",
    async run(ctx) {
      if (!ctx.dbHelper.isAvailable()) {
        skipTest("SKIPPED_REQUIRES_TIME_HELPER", "Requires --allow-db-time-helper to advance focus completion");
      }
      const cleanup = new CleanupRegistry();
      try {
        const studyBefore = await ctx.client.apiAs("C", "/api/study");
        const beforeSec = studyBefore.data.todaySeconds;

        cleanup.trackActiveStudySession(ctx.client, "C");
        const judgeC = await ctx.client.ensureJudge("C");
        const prevNote = (await ctx.client.apiAs("C", "/api/notes")).data.items.find((i) => i.author.id === judgeC.userId);
        cleanup.trackNote(ctx.client, "C", prevNote);

        const noteText = `Sprint ${ctx.runId.slice(0, 6)}`;
        await ctx.client.apiAs("C", "/api/notes", { method: "PUT", jsonBody: { text: noteText } });

        const startRes = await ctx.client.apiAs("C", "/api/study", {
          method: "POST",
          jsonBody: { action: "start", mode: "25/5", topic: "Morning sprint", requestId: randomUUID() },
        });
        const sessionId = startRes.data.session.id;
        cleanup.trackSyntheticSession(ctx.dbHelper, sessionId);

        await ctx.dbHelper.backdateRunningSessionDeadline(sessionId, 3);
        await ctx.client.apiAs("C", "/api/study");

        const notesRes = await ctx.client.apiAs("C", "/api/notes");
        const entry = notesRes.data.items.find((i) => i.author.id === judgeC.userId);
        assert(entry, "Note entry present");
        assertEqual(entry.todaySeconds, beforeSec + 1500, "NotesRow todaySeconds credited +1500s");
        assertEqual(entry.text, noteText, "Saved note text preserved");
      } finally {
        const errs = await cleanup.runAll();
        if (errs.length) throw new Error(errs.join("; "));
      }
    },
  },
  {
    id: "T3-04",
    tier: 3,
    feature: 4,
    name: "Focus Timer + Today's Hours Card + Feed multi-session refresh",
    async run(ctx) {
      if (!ctx.dbHelper.isAvailable()) {
        skipTest("SKIPPED_REQUIRES_TIME_HELPER", "Requires --allow-db-time-helper for multi-session completion");
      }
      const cleanup = new CleanupRegistry();
      try {
        const judgeA = await ctx.client.ensureJudge("A");
        const state0 = await ctx.client.apiAs("A", "/api/study");
        const istDate = state0.data.istDate;
        await trackTodayStudyCard(ctx, cleanup, "A", istDate);

        const b1 = await ctx.dbHelper.insertSyntheticCompletedSession(judgeA.userId, { mode: "25/5" });
        cleanup.trackSyntheticSession(ctx.dbHelper, b1.id);

        const c1Res = await ctx.client.apiAs("A", "/api/study/card", { method: "POST", jsonBody: { label: "T3-04" } });
        const card1 = c1Res.data.post;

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
          jsonBody: { text: `T3-04 comment [e2e:${ctx.runId}]` },
        });
        assertEqual(commRes.status, 201, "B comments on card");
        cleanup.trackComment(ctx.client, "B", card1.id, commRes.data.comment.id);

        const p1Res = await ctx.client.apiAs("A", "/api/feed", {
          method: "POST",
          jsonBody: { text: `Post above card [e2e:${ctx.runId}]` },
        });
        const p1Id = p1Res.data.post.id;
        cleanup.trackPost(ctx.client, "A", p1Id);

        const b2 = await ctx.dbHelper.insertSyntheticCompletedSession(judgeA.userId, { mode: "25/5" });
        cleanup.trackSyntheticSession(ctx.dbHelper, b2.id);

        const c2Res = await ctx.client.apiAs("A", "/api/study/card", { method: "POST", jsonBody: {} });
        const card2 = c2Res.data.post;
        assertEqual(card2.id, card1.id, "Same card updated in place");
        assertEqual(card2.studySeconds, card1.studySeconds + 1500, "Seconds increased by 25m");
        assertEqual(card2.studySessionCount, card1.studySessionCount + 1, "Session count incremented");
        assert(card2.heartCount >= 1 && card2.commentCount >= 1, "Hearts and comments preserved");

        const feedIds = (await ctx.client.apiAs("A", "/api/feed?limit=50")).data.items.map((p) => p.id);
        assert(feedIds.indexOf(p1Id) < feedIds.indexOf(card2.id), "Refreshed card stays below newer post P1");
      } finally {
        const errs = await cleanup.runAll();
        if (errs.length) throw new Error(errs.join("; "));
      }
    },
  },
  {
    id: "T3-05",
    tier: 3,
    feature: 2,
    name: "Profile + Feed + Comments identity propagation",
    async run(ctx) {
      const cleanup = new CleanupRegistry();
      let context;
      try {
        const snapC = await ctx.client.refreshJudgeProfile("C");
        assert(snapC, "JUDGE_C profile required");
        cleanup.trackProfileSnapshot(ctx.client, "C", snapC);
        cleanup.trackAvatar(ctx.client, "C", false);

        const postRes = await ctx.client.apiAs("C", "/api/feed", {
          method: "POST",
          jsonBody: { text: `Identity propagation [e2e:${ctx.runId}]` },
        });
        const postId = postRes.data.post.id;
        cleanup.trackPost(ctx.client, "C", postId);

        const nextDisplay = `PropC ${ctx.runId.slice(0, 6)}`;
        await ctx.client.apiAs("C", "/api/profile", {
          method: "PATCH",
          jsonBody: {
            displayName: nextDisplay,
            username: snapC.username,
            bio: snapC.bio ?? "",
            studyTags: snapC.studyTags ?? [],
          },
        });

        const avatarForm = new FormData();
        avatarForm.append("image", new Blob([buildValidPng(24, 24)], { type: "image/png" }), "av.png");
        const avRes = await ctx.client.apiAs("C", "/api/profile/avatar", { method: "POST", multipart: avatarForm });
        assertEqual(avRes.status, 200, "Upload avatar on C");

        context = await ctx.client.newJudgeContext("A");
        const page = await ctx.client.newPage(context);
        await page.goto(`${ctx.baseUrl}/posts/${encodeURIComponent(postId)}`, { waitUntil: "networkidle" });
        const headerText = (await page.locator("article.moku-post header.moku-post-header").textContent()) || "";
        assertIncludes(headerText, nextDisplay, "Updated displayName propagated to post");
        assert(await page.locator("article.moku-post header.moku-post-header img").count() > 0, "Avatar propagated to post");

        await page.locator(`article.moku-post header a[href='/u/${snapC.username}']`).click();
        await page.waitForURL(`**/u/${snapC.username}`);
      } finally {
        if (context) await context.close().catch(() => {});
        const errs = await cleanup.runAll();
        if (errs.length) throw new Error(errs.join("; "));
      }
    },
  },
  {
    id: "T3-06",
    tier: 3,
    feature: 3,
    name: "Feed + Direct Link + Discover -> Profile journey",
    async run(ctx) {
      const cleanup = new CleanupRegistry();
      let ctxB;
      let ctxA;
      try {
        const judgeA = await ctx.client.ensureJudge("A");
        const postRes = await ctx.client.apiAs("A", "/api/feed", {
          method: "POST",
          jsonBody: { text: `Discover to comment [e2e:${ctx.runId}]` },
        });
        const postId = postRes.data.post.id;
        cleanup.trackPost(ctx.client, "A", postId);

        ctxB = await ctx.client.newJudgeContext("B", { permissions: ["clipboard-read", "clipboard-write"] });
        ctxA = await ctx.client.newJudgeContext("A");
        const pageB = await ctx.client.newPage(ctxB);
        await Promise.all([
          pageB.waitForResponse((response) =>
            new URL(response.url()).pathname === "/api/discover" && response.ok(),
          ),
          pageB.goto(`${ctx.baseUrl}/discover`, { waitUntil: "domcontentloaded" }),
        ]);
        await Promise.all([
          pageB.waitForResponse((response) => {
            const url = new URL(response.url());
            return url.pathname === "/api/discover" &&
              url.searchParams.get("q") === judgeA.profile.username &&
              response.ok();
          }),
          pageB.locator("#moku-discover-query").fill(judgeA.profile.username),
        ]);
        await pageB.locator(`li.moku-discover-card a[href='/u/${judgeA.profile.username}']`).first().click();
        await pageB.waitForURL(`**/u/${judgeA.profile.username}`);

        await pageB.getByRole("navigation", { name: "Main navigation" })
          .getByRole("link", { name: "Feed", exact: true }).click();
        await pageB.waitForURL("**/feed");

        const card = pageB.locator("article.moku-post", { hasText: `Discover to comment [e2e:${ctx.runId}]` }).first();
        await card.getByRole("button", { name: /^Comments,/ }).click();
        const commentMsg = `Cross-feature reply [e2e:${ctx.runId}]`;
        await card.locator(".moku-comment-form input").fill(commentMsg);
        const [cRes] = await Promise.all([
          pageB.waitForResponse((r) => r.url().endsWith(`/api/feed/${postId}/comments`) && r.request().method() === "POST"),
          card.getByRole("button", { name: "Reply" }).click(),
        ]);
        cleanup.trackComment(ctx.client, "B", postId, (await cRes.json()).comment.id);

        await card.getByRole("button", { name: "Copy post link" }).click();
        await card.locator("[role='status']", { hasText: "Post link copied." }).waitFor();
        const copiedUrl = await pageB.evaluate(() => navigator.clipboard.readText());
        assertEqual(copiedUrl, `${ctx.baseUrl}/posts/${postId}`, "Copied post URL");

        const pageA = await ctx.client.newPage(ctxA);
        await pageA.goto(copiedUrl, { waitUntil: "domcontentloaded" });
        await pageA.locator(".moku-comment", { hasText: commentMsg }).waitFor();
      } finally {
        if (ctxB) await ctxB.close().catch(() => {});
        if (ctxA) await ctxA.close().catch(() => {});
        const errs = await cleanup.runAll();
        if (errs.length) throw new Error(errs.join("; "));
      }
    },
  },
  {
    id: "T3-07",
    tier: 3,
    feature: 6,
    name: "Notes Row (Feed <-> Inbox) cross-surface consistency",
    async run(ctx) {
      if (!ctx.dmEnabled) skipTest("SKIPPED_DM_DISABLED", "DM_ENABLED=false");
      const cleanup = new CleanupRegistry();
      const judgeA = await ctx.client.ensureJudge("A");
      const prev = (await ctx.client.apiAs("A", "/api/notes")).data.items.find((i) => i.author.id === judgeA.userId);
      cleanup.trackNote(ctx.client, "A", prev);

      const context = await ctx.client.newJudgeContext("A");
      try {
        const page = await ctx.client.newPage(context);
        await page.goto(`${ctx.baseUrl}/feed`, { waitUntil: "networkidle" });
        const noteText = `Cross surface ${ctx.runId.slice(0, 6)}`;
        await page.locator("section.moku-notes button", { hasText: /Add note|Edit note/ }).click();
        await page.locator("#moku-note-text").fill(noteText);
        await page.getByRole("button", { name: "Save note" }).click();
        await page.locator("ul.moku-note-strip li.moku-note-item", { hasText: noteText }).waitFor();

        await page.goto(`${ctx.baseUrl}/inbox`, { waitUntil: "networkidle" });
        await page.locator("ul.moku-note-strip li.moku-note-item", { hasText: noteText }).waitFor();

        await page.locator("section.moku-notes button", { hasText: "Edit note" }).click();
        await page.getByRole("button", { name: "Remove note" }).click();
        await page.locator("section.moku-notes [role='status']", { hasText: "Note removed." }).waitFor();

        await page.goto(`${ctx.baseUrl}/feed`, { waitUntil: "networkidle" });
        assertEqual(
          await page.locator("ul.moku-note-strip li.moku-note-item", { hasText: noteText }).count(),
          0,
          "Removed note on /inbox is gone on /feed",
        );
      } finally {
        await context.close();
        const errs = await cleanup.runAll();
        if (errs.length) throw new Error(errs.join("; "));
      }
    },
  },
  {
    id: "T3-08",
    tier: 3,
    feature: 9,
    name: "Profile + Encrypted Inbox Message deep-link prefill",
    async run(ctx) {
      if (!ctx.dmEnabled) skipTest("SKIPPED_DM_DISABLED", "DM_ENABLED=false");
      const judgeB = await ctx.client.ensureJudge("B");

      const ctxA = await ctx.client.newJudgeContext("A");
      const ctxB = await ctx.client.newJudgeContext("B");
      try {
        const pageB = await ctx.client.newPage(ctxB);
        await runInboxGate(ctx, pageB, "B");

        const pageA = await ctx.client.newPage(ctxA);
        await runInboxGate(ctx, pageA, "A");

        await pageA.goto(`${ctx.baseUrl}/u/${encodeURIComponent(judgeB.profile.username)}`, { waitUntil: "networkidle" });
        await pageA.getByRole("link", { name: "Message", exact: true }).click();
        await pageA.waitForURL(`**/inbox?to=${judgeB.profile.username}`);

        assertEqual(await pageA.locator("#inbox-member").inputValue(), judgeB.profile.username, "Recipient pre-filled");
        await pageA.getByRole("button", { name: "Open", exact: true }).click();
        await pageA.locator(`section[aria-label='Conversation with ${judgeB.profile.displayName}']`).waitFor();
      } finally {
        await ctxA.close();
        await ctxB.close();
      }
    },
  },
  {
    id: "T3-09",
    tier: 3,
    feature: 8,
    name: "Security (Origin + Auth) + Study/Social mutations barrier",
    async run(ctx) {
      const cookies = await ctx.client.getJudgeCookies("A");
      const endpoints = [
        ["POST", "/api/study", { action: "start", mode: "25/5", topic: "Origin block", requestId: randomUUID() }],
        ["POST", "/api/study/card", { label: "Origin block" }],
        ["PUT", "/api/notes", { text: `Origin block ${ctx.runId.slice(0, 6)}` }],
        ["POST", "/api/feed", { text: `Origin block ${ctx.runId}` }],
      ];
      if (ctx.dmEnabled) {
        endpoints.push(["POST", "/api/dm", { action: "start", peerId: randomUUID() }]);
      }

      for (const [method, endpoint, payload] of endpoints) {
        const res = await rawHttp(ctx.baseUrl, endpoint, {
          method,
          headers: { origin: "https://attacker.example", "content-type": "application/json" },
          body: JSON.stringify(payload),
          cookies,
        });
        assertEqual(res.status, 403, `Cross-origin ${method} ${endpoint} returns 403`);
        assertEqual(res.data?.error?.code, "INVALID_ORIGIN", "INVALID_ORIGIN");
      }

      const feedCheck = await ctx.client.apiAs("A", "/api/feed?limit=10");
      assert(
        !feedCheck.data.items.some((p) => p.text === `Origin block ${ctx.runId}`),
        "Cross-origin POST /api/feed caused zero DB mutation",
      );
    },
  },
  {
    id: "T3-10",
    tier: 3,
    feature: 9,
    name: "Encrypted Inbox + Realtime + Fresh Browser Restore catch-up",
    async run(ctx) {
      if (!ctx.dmEnabled) skipTest("SKIPPED_DM_DISABLED", "DM_ENABLED=false");

      const judgeA = await ctx.client.ensureJudge("A");
      const judgeB = await ctx.client.ensureJudge("B");

      const ctxB = await ctx.client.newJudgeContext("B");
      const ctxA = await ctx.client.newJudgeContext("A");
      try {
        const pageB = await ctx.client.newPage(ctxB);
        await runInboxGate(ctx, pageB, "B");
        const { convo: convoB } = await openAndVerifyThread(pageB, judgeA.profile.username);

        const pageA = await ctx.client.newPage(ctxA);
        await runInboxGate(ctx, pageA, "A");
        const { convo: convoA } = await openAndVerifyThread(pageA, judgeB.profile.username);

        const liveMsg = `T3-10 live [e2e:${ctx.runId}]`;
        await convoB.locator("#encrypted-message").fill(liveMsg);
        await convoB.getByRole("button", { name: "Send" }).click();
        await convoA.locator("ol[aria-label='Messages'] li", { hasText: liveMsg }).waitFor({ timeout: 15_000 });

        // Simulate A offline while B sends 2 missed messages
        await ctxA.setOffline(true);
        const missed1 = `T3-10 missed-1 [e2e:${ctx.runId}]`;
        const missed2 = `T3-10 missed-2 [e2e:${ctx.runId}]`;
        for (const msg of [missed1, missed2]) {
          await convoB.locator("#encrypted-message").fill(msg);
          await convoB.getByRole("button", { name: "Send" }).click();
          await convoB.locator("ol[aria-label='Messages'] li", { hasText: msg }).waitFor({ timeout: 10_000 });
        }

        await ctxA.setOffline(false);
        await pageA.reload({ waitUntil: "networkidle" });
        const { convo: caughtUp } = await openAndVerifyThread(pageA, judgeB.profile.username);
        await caughtUp.locator("ol[aria-label='Messages'] li", { hasText: missed1 }).waitFor({ timeout: 10_000 });
        await caughtUp.locator("ol[aria-label='Messages'] li", { hasText: missed2 }).waitFor({ timeout: 10_000 });
        const allText = await caughtUp.locator("ol[aria-label='Messages'] li").allTextContents();
        assert(
          allText.findIndex((t) => t.includes(missed1)) < allText.findIndex((t) => t.includes(missed2)),
          "Recovered missed ciphertext decrypted in seq order",
        );
      } finally {
        await ctxA.close();
        await ctxB.close();
      }
    },
  },
];

import { CleanupRegistry } from "../lib/cleanup.mjs";
import { buildValidPng } from "../lib/client.mjs";
import { assert, assertEqual, assertIncludes, skipTest } from "../lib/assertions.mjs";

export const tests = [
  {
    id: "T1-F2-01",
    tier: 1,
    feature: 2,
    name: "Onboarding new confirmed account",
    async run(ctx) {
      if (!ctx.dbHelper.isAvailable()) {
        skipTest("SKIPPED_REQUIRES_TIME_HELPER", "Requires --allow-db-time-helper to reset & restore JUDGE_C profile");
      }
      const cleanup = new CleanupRegistry();
      let context;
      try {
        const judgeC = await ctx.client.ensureJudge("C");
        const originalRow = await ctx.dbHelper.getProfileRow(judgeC.userId);
        const originalDm = await ctx.dbHelper.getDmIdentityRow(judgeC.userId);

        // LIFO order: register dm_identity restore first so profile row exists when it runs
        if (originalDm) {
          cleanup.register("restore JUDGE_C dm_identity", async () => {
            const currentDm = await ctx.dbHelper.getDmIdentityRow(judgeC.userId);
            if (!currentDm) {
              await ctx.dbHelper.insertDmIdentityRow(originalDm);
            }
          });
        }
        if (originalRow) {
          cleanup.register("restore JUDGE_C profile row", async () => {
            await ctx.dbHelper.upsertProfileRow(originalRow);
          });
        }

        context = await ctx.client.newJudgeContext("C");
        await ctx.dbHelper.deleteProfileRow(judgeC.userId);

        const page = await ctx.client.newPage(context);
        await page.goto(`${ctx.baseUrl}/feed`, { waitUntil: "networkidle" });
        await page.waitForURL("**/onboarding");
        assertEqual((await page.locator("h1#profile-title").textContent())?.trim(), "Make it yours.", "onboarding h1");

        const targetUsername = originalRow?.username || `judge_c_${ctx.runId.slice(0, 6)}`;
        const existing = await ctx.client.ensureJudge("A");
        await page.getByLabel("Display name").fill("Judge C Onboarding");
        await page.getByLabel("Username").fill(existing.profile.username);
        await page.getByRole("button", { name: "Continue" }).click();
        await page.getByLabel("Study tags").fill("Systems, Math");
        await page.reload({ waitUntil: "networkidle" });
        assertEqual(await page.getByLabel("Study tags").inputValue(), "Systems, Math", "Interrupted setup resumes with subjects");
        await page.getByRole("button", { name: "Continue" }).click();
        await page.locator("input[name='first-focus'][value='50/10']").check({ force: true });
        await page.getByRole("button", { name: "See the tour" }).click();
        const features = page.getByRole("navigation", { name: "Tour features" });
        const expectedFeatures = ["My Desk", "Focus", "Library", "Feed", ...(ctx.dmEnabled ? ["Messages"] : [])];
        await features.waitFor();
        assertEqual((await features.getByRole("button").allTextContents()).map((label) => label.trim()).join(", "), expectedFeatures.join(", "), "Tour matches the enabled navigation features");
        await page.getByRole("button", { name: "Next", exact: true }).click();
        await page.reload({ waitUntil: "networkidle" });
        await features.getByRole("button", { name: "Focus", exact: true }).waitFor();
        assertEqual((await features.locator('[aria-current="step"]').textContent())?.trim(), "Focus", "Interrupted tour resumes at the current stop");
        await page.getByRole("button", { name: "Skip tour" }).click();
        await page.getByRole("alert").filter({ hasText: "That username is taken" }).waitFor();
        assertEqual(await page.getByLabel("Username").getAttribute("aria-invalid"), "true", "Duplicate username is identified");
        await page.getByLabel("Username").fill(targetUsername);
        await page.getByRole("button", { name: "Continue" }).click();
        assertEqual(await page.getByLabel("Study tags").inputValue(), "Systems, Math", "Subjects kept after a duplicate username");
        await page.getByRole("button", { name: "Continue" }).click();
        await page.getByRole("button", { name: "See the tour" }).click();
        await features.getByRole("button", { name: expectedFeatures.at(-1), exact: true }).click();

        const [patchRes] = await Promise.all([
          page.waitForResponse((res) => res.url().endsWith("/api/profile") && res.request().method() === "PATCH"),
          page.getByRole("button", { name: "Go to Focus" }).click(),
        ]);
        assertEqual(patchRes.status(), 200, "PATCH /api/profile on onboarding");
        assertEqual((await patchRes.json()).profile.studyTags.join(", "), "Systems, Math", "Saved study tags");

        await page.waitForURL(/\/focus\?mode=50%2F10/);
        assert(await page.locator("input[name='study-mode'][value='50/10']").isChecked(), "Focus mode carries through");
        await page.getByRole("button", { name: "Start focusing" }).click();
        await page.getByRole("button", { name: "Pause", exact: true }).waitFor();
        await page.getByRole("button", { name: "End session" }).click();
        await page.getByText("Ready to focus", { exact: true }).waitFor();
        await page.goto(`${ctx.baseUrl}/onboarding`, { waitUntil: "networkidle" });
        await page.waitForURL("**/desk");
        await page.goto(`${ctx.baseUrl}/settings`);
        await page.getByRole("link", { name: "Take the Moku tour" }).click();
        await page.waitForURL("**/settings/tour");
        await features.getByRole("button", { name: "Library", exact: true }).click();
        await page.getByRole("link", { name: "Open Library" }).click();
        await page.waitForURL("**/library");
      } finally {
        if (context) await context.close().catch(() => {});
        const errs = await cleanup.runAll();
        if (errs.length) throw new Error(errs.join("; "));
      }
    },
  },
  {
    id: "T1-F2-02",
    tier: 1,
    feature: 2,
    name: "View & edit own profile fields",
    async run(ctx) {
      const cleanup = new CleanupRegistry();
      let context;
      try {
        const judgeA = await ctx.client.ensureJudge("A");
        const snapshot = await ctx.client.refreshJudgeProfile("A");
        assert(snapshot, "JUDGE_A must have an existing profile");

        cleanup.trackProfileSnapshot(ctx.client, "A", snapshot);
        context = await ctx.client.newJudgeContext("A");
        const page = await ctx.client.newPage(context);
        await page.goto(`${ctx.baseUrl}/profile`, { waitUntil: "networkidle" });
        assertEqual((await page.locator("h1").textContent())?.trim(), "My profile", "own profile h1");

        await page.getByRole("button", { name: "Edit profile" }).click();
        const editor = page.locator("section.moku-profile-editor");
        await editor.waitFor();

        const nextName = `${snapshot.displayName.slice(0, 30)} E2E`;
        const nextBio = `Focused on algorithms [e2e:${ctx.runId}]`;
        const nextTags = "Algorithms, Databases, Distributed Systems";

        await editor.locator("input[name='displayName']").fill(nextName);
        await editor.locator("textarea[name='bio']").fill(nextBio);
        await editor.locator("input[name='studyTags']").fill(nextTags);

        const [patchRes] = await Promise.all([
          page.waitForResponse((res) => res.url().endsWith("/api/profile") && res.request().method() === "PATCH"),
          editor.getByRole("button", { name: "Save profile" }).click(),
        ]);
        assertEqual(patchRes.status(), 200, "PATCH /api/profile status");

        await page.locator("[role='status']", { hasText: "Profile saved." }).waitFor();
        await page.reload({ waitUntil: "networkidle" });

        assertIncludes((await page.locator("section.moku-profile-card").textContent()) || "", nextName, "updated displayName");
        assertIncludes((await page.locator(".moku-profile-details").textContent()) || "", nextBio, "updated bio");
        assertIncludes((await page.locator("ul.moku-tags").textContent()) || "", "Algorithms", "updated study tag");
        assertEqual(judgeA.userId.length > 0, true, "judgeA userId present");
      } finally {
        if (context) await context.close().catch(() => {});
        const errs = await cleanup.runAll();
        if (errs.length) throw new Error(errs.join("; "));
      }
    },
  },
  {
    id: "T1-F2-03",
    tier: 1,
    feature: 2,
    name: "Avatar upload, authenticated render & removal",
    async run(ctx) {
      const cleanup = new CleanupRegistry();
      let context;
      try {
        const snapshot = await ctx.client.refreshJudgeProfile("C");
        assert(snapshot, "JUDGE_C must have a profile");
        cleanup.trackAvatar(ctx.client, "C", Boolean(snapshot.avatarUrl));

        context = await ctx.client.newJudgeContext("C");
        const page = await ctx.client.newPage(context);
        await page.goto(`${ctx.baseUrl}/profile`, { waitUntil: "networkidle" });
        await page.getByRole("button", { name: "Edit profile" }).click();

        const pngBuf = buildValidPng(32, 32);
        const fileInput = page.locator("section.moku-profile-editor .moku-avatar-picker input[type='file']");
        await fileInput.setInputFiles({ name: "avatar.png", mimeType: "image/png", buffer: pngBuf });
        const [uploadRes] = await Promise.all([
          page.waitForResponse((res) => res.url().endsWith("/api/profile/avatar") && res.request().method() === "POST"),
          page.getByRole("button", { name: "Use photo" }).click(),
        ]);
        assertEqual(uploadRes.status(), 200, "POST /api/profile/avatar status");
        const uploadJson = await uploadRes.json();
        const avatarUrl = uploadJson.profile?.avatarUrl;
        assert(typeof avatarUrl === "string" && avatarUrl.startsWith("/api/profile/avatar/"), `Unexpected avatarUrl: ${avatarUrl}`);

        await page.locator("[role='status']", { hasText: "Profile photo updated." }).waitFor();

        const imgOk = await page.locator("section.moku-profile-card img").evaluate((img) => (
          img instanceof HTMLImageElement && img.complete && img.naturalWidth > 0
        ));
        assert(imgOk, "Uploaded avatar <img> must decode with naturalWidth > 0");

        const imgFetch = await ctx.client.apiAs("C", avatarUrl);
        assertEqual(imgFetch.status, 200, "GET avatar bytes status");
        assertIncludes(imgFetch.contentType, "image/webp", "avatar Content-Type");
        assertIncludes(imgFetch.headers.get("cache-control") || "", "no-store", "avatar Cache-Control");
        assertEqual(imgFetch.headers.get("x-content-type-options"), "nosniff", "avatar nosniff");

        const [delRes] = await Promise.all([
          page.waitForResponse((res) => res.url().endsWith("/api/profile/avatar") && res.request().method() === "DELETE"),
          page.getByRole("button", { name: "Remove photo" }).click(),
        ]);
        assertEqual(delRes.status(), 200, "DELETE /api/profile/avatar status");
        const delJson = await delRes.json();
        assertEqual(delJson.profile?.avatarUrl, null, "avatarUrl cleared to null");
      } finally {
        if (context) await context.close().catch(() => {});
        const errs = await cleanup.runAll();
        if (errs.length) throw new Error(errs.join("; "));
      }
    },
  },
  {
    id: "T1-F2-04",
    tier: 1,
    feature: 2,
    name: "View another member's public profile /u/[username]",
    async run(ctx) {
      const judgeB = await ctx.client.ensureJudge("B");
      const profileB = await ctx.client.refreshJudgeProfile("B");
      assert(profileB, "JUDGE_B must have a profile");

      const context = await ctx.client.newJudgeContext("A");
      try {
        const page = await ctx.client.newPage(context);
        await page.goto(`${ctx.baseUrl}/u/${encodeURIComponent(profileB.username)}`, { waitUntil: "networkidle" });

        assertEqual((await page.locator("h1").textContent())?.trim(), "Profile", "other member profile h1");
        const cardText = (await page.locator("section.moku-profile-card").textContent()) || "";
        assertIncludes(cardText, profileB.displayName, "peer displayName");
        assertIncludes(cardText, `@${profileB.username}`, "peer @username");
        assertEqual(await page.getByRole("button", { name: "Edit profile" }).count(), 0, "Edit profile hidden on peer");
        assertEqual(await page.getByRole("button", { name: "Sign out" }).count(), 0, "Sign out hidden on peer");

        await page.locator("a.moku-back[href='/library']").click();
        await page.waitForURL("**/library");
        assert(judgeB.userId.length > 0, "judgeB userId verified");
      } finally {
        await context.close();
      }
    },
  },
  {
    id: "T1-F2-05",
    tier: 1,
    feature: 2,
    name: "Browse onboarded profiles from Discover",
    async run(ctx) {
      const profileB = await ctx.client.refreshJudgeProfile("B");
      assert(profileB, "JUDGE_B must have a profile");

      const context = await ctx.client.newJudgeContext("A");
      try {
        const page = await ctx.client.newPage(context);
        await page.goto(`${ctx.baseUrl}/discover`, { waitUntil: "networkidle" });

        const cardLink = page.locator(`li.moku-discover-card a[href='/u/${encodeURIComponent(profileB.username)}']`).first();
        await cardLink.waitFor();
        await cardLink.click();

        await page.waitForURL(`**/u/${profileB.username}`);
        const cardText = (await page.locator("section.moku-profile-card").textContent()) || "";
        assertIncludes(cardText, profileB.displayName, "navigated peer displayName");
      } finally {
        await context.close();
      }
    },
  },
];

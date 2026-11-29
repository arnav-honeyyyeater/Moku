import {
  assert,
  assertCookieFlags,
  assertEqual,
  assertIncludes,
  skipTest,
} from "../lib/assertions.mjs";
import { rawHttp } from "../lib/client.mjs";

export const tests = [
  {
    id: "T1-F1-01",
    tier: 1,
    feature: 1,
    name: "Public landing & closed-signup CTA",
    async run(ctx) {
      const context = await ctx.client.newAnonContext();
      try {
        const page = await ctx.client.newPage(context);
        await page.goto(`${ctx.baseUrl}/`, { waitUntil: "networkidle" });

        const heading = await page.locator("h1#intro-title").textContent();
        assertEqual(heading?.trim(), "Study in sync.", "landing h1");

        const signInLink = page.locator("header.moku-landing-nav a[href='/auth/login']");
        assert(await signInLink.isVisible(), "Header Sign in link should be visible");

        const signupsOpen = ctx.signupsOpen;
        const expectedCtaHref = signupsOpen ? "/auth/signup" : "/auth/login";
        const expectedCtaText = signupsOpen ? "Create account" : "Sign in to Moku";
        const heroCta = page.locator(`section.moku-hero a[href='${expectedCtaHref}']`);
        assert(await heroCta.isVisible(), `Hero CTA ${expectedCtaHref} should be visible`);
        assertIncludes((await heroCta.textContent()) || "", expectedCtaText, "Hero CTA text");

        const heroPhotoOk = await page.locator("img.moku-hero-photo").evaluate((img) => (
          img instanceof HTMLImageElement && img.complete && img.naturalWidth > 0
        ));
        assert(heroPhotoOk, "Landing hero photo naturalWidth must be > 0");

        await page.locator("footer.moku-landing-footer a[href='/privacy']").click();
        await page.waitForURL("**/privacy");
        assertEqual((await page.locator("h1").textContent())?.trim(), "Privacy", "Privacy page h1");
      } finally {
        await context.close();
      }
    },
  },
  {
    id: "T1-F1-02",
    tier: 1,
    feature: 1,
    name: "Judge account login & session cookies",
    async run(ctx) {
      const judge = ctx.client.getJudgeConfig("A");
      const context = await ctx.client.newAnonContext();
      try {
        const page = await ctx.client.newPage(context);
        await page.goto(`${ctx.baseUrl}/auth/login`, { waitUntil: "networkidle" });
        assertEqual((await page.locator("h1#auth-title").textContent())?.trim(), "Welcome back.", "login title");

        const turnstileVisible = await page.locator(".moku-captcha").count();
        if (turnstileVisible > 0 || ctx.turnstileEnabled) {
          skipTest("SKIPPED_TURNSTILE_CHALLENGE", "Interactive Turnstile widget enabled in login UI");
        }

        await page.getByLabel("Email address").fill(judge.email);
        await page.getByLabel("Password").fill(judge.password);

        const [loginRes] = await Promise.all([
          page.waitForResponse((res) => res.url().endsWith("/api/auth/login") && res.request().method() === "POST"),
          page.getByRole("button", { name: "Sign in" }).click(),
        ]);
        assertEqual(loginRes.status(), 200, "POST /api/auth/login status");

        await page.waitForURL(/\/(feed|onboarding)/);
        const cookies = await context.cookies(ctx.baseUrl);
        assertCookieFlags(cookies);

        await page.goto(`${ctx.baseUrl}/`, { waitUntil: "networkidle" });
        assert(/\/(feed|onboarding)/.test(page.url()), `Expected GET / when signed in to redirect to /feed or /onboarding, got ${page.url()}`);
      } finally {
        await context.close();
      }
    },
  },
  {
    id: "T1-F1-03",
    tier: 1,
    feature: 1,
    name: "Forgot password request UI & 202 contract",
    async run(ctx) {
      if (ctx.turnstileEnabled) {
        skipTest("SKIPPED_TURNSTILE_CHALLENGE", "Interactive Turnstile required on /auth/forgot");
      }
      const context = await ctx.client.newAnonContext();
      try {
        const page = await ctx.client.newPage(context);
        await page.goto(`${ctx.baseUrl}/auth/forgot`, { waitUntil: "networkidle" });
        assertEqual((await page.locator("h1#auth-title").textContent())?.trim(), "Reset your password.", "forgot title");

        const syntheticEmail = `e2e-forgot-${ctx.runId}@example.invalid`;
        await page.getByLabel("Email address").fill(syntheticEmail);

        const [forgotRes] = await Promise.all([
          page.waitForResponse((res) => res.url().endsWith("/api/auth/forgot") && res.request().method() === "POST"),
          page.getByRole("button", { name: "Send reset link" }).click(),
        ]);
        assertEqual(forgotRes.status(), 202, "POST /api/auth/forgot status");
        const body = await forgotRes.json();
        assertEqual(body.accepted, true, "forgot accepted flag");

        await page.locator("h1#auth-title", { hasText: "Check your inbox." }).waitFor();
        const statusMsg = await page.locator("[role='status']").textContent();
        assertIncludes(statusMsg || "", "reset link", "forgot status text");
      } finally {
        await context.close();
      }
    },
  },
  {
    id: "T1-F1-04",
    tier: 1,
    feature: 1,
    name: "Clean sign-out & protected route lock",
    async run(ctx) {
      if (ctx.turnstileEnabled) {
        skipTest("SKIPPED_TURNSTILE_CHALLENGE", "Interactive Turnstile required on /api/auth/login");
      }
      const judge = ctx.client.getJudgeConfig("C");
      const context = await ctx.client.newAnonContext();
      try {
        const page = await ctx.client.newPage(context);
        const loginRes = await context.request.post(`${ctx.baseUrl}/api/auth/login`, {
          headers: { origin: ctx.baseUrl, "content-type": "application/json" },
          data: { email: judge.email, password: judge.password },
        });
        assertEqual(loginRes.status(), 200, "Judge C login for sign-out test");

        await page.goto(`${ctx.baseUrl}/profile`, { waitUntil: "networkidle" });
        const [logoutRes] = await Promise.all([
          page.waitForResponse((res) => res.url().endsWith("/api/auth/logout") && res.request().method() === "POST"),
          page.getByRole("button", { name: "Sign out" }).click(),
        ]);
        assertEqual(logoutRes.status(), 200, "POST /api/auth/logout status");
        assertEqual((await logoutRes.json()).signedOut, true, "signedOut flag");

        await page.waitForURL("**/auth/login");

        await page.goto(`${ctx.baseUrl}/feed`, { waitUntil: "networkidle" });
        assert(page.url().includes("/auth/login"), `Expected /feed after sign-out to redirect to /auth/login, got ${page.url()}`);

        const cookies = await context.cookies(ctx.baseUrl);
        const apiRes = await rawHttp(ctx.baseUrl, "/api/profile", { cookies });
        assertEqual(apiRes.status, 401, "GET /api/profile after logout");
        assertEqual(apiRes.data?.error?.code, "SIGNED_OUT", "error code after logout");
      } finally {
        await context.close();
      }
    },
  },
  {
    id: "T1-F1-05",
    tier: 1,
    feature: 1,
    name: "Realtime short-lived token issuance",
    async run(ctx) {
      const context = await ctx.client.newJudgeContext("A");
      try {
        const res = await ctx.client.apiAs("A", "/api/auth/realtime-token");
        assertEqual(res.status, 200, "GET /api/auth/realtime-token status");
        assert(typeof res.data?.accessToken === "string" && res.data.accessToken.length > 20, "accessToken must be non-empty string");
        assert(typeof res.data?.expiresAt === "number" && res.data.expiresAt > Math.floor(Date.now() / 1000), "expiresAt must be future unix timestamp");
        assertIncludes(res.headers.get("cache-control") || "", "no-store", "Cache-Control no-store");

        const page = await ctx.client.newPage(context);
        await page.goto(`${ctx.baseUrl}/feed`, { waitUntil: "networkidle" });
        const lsMatches = await page.evaluate((token) => {
          for (let i = 0; i < localStorage.length; i += 1) {
            const k = localStorage.key(i);
            const v = k ? localStorage.getItem(k) : "";
            if (v && v.includes(token)) return true;
          }
          return false;
        }, res.data.accessToken);
        assert(!lsMatches, "Realtime accessToken must not be persisted in localStorage");
      } finally {
        await context.close();
      }
    },
  },
];

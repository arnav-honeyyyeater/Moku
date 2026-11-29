import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  confirm,
  forgot,
  login,
  logout,
  realtimeToken,
  resend,
  reset,
  signup,
} from "@/lib/moku/server/auth-handlers";
import {
  createMockAuthClient,
  makeAuthError,
  makeRequest,
  makeSession,
  makeUser,
  withEnv,
} from "./helpers";

let mockAuth = createMockAuthClient();
const limitMock = vi.fn();

vi.mock("server-only", () => ({}));
vi.mock("@/lib/moku/server/auth", () => ({
  authClient: vi.fn(async () => mockAuth),
  recoveryAuthClient: vi.fn(() => mockAuth),
}));
vi.mock("@/lib/moku/server/rate-limit", () => ({
  limit: (...args: unknown[]) => limitMock(...args),
}));

describe("auth-handlers", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockAuth = createMockAuthClient();
    limitMock.mockResolvedValue(undefined);
  });

  it("enforces same-origin on all mutating auth handlers", async () => {
    const badOrigin = "https://evil.example";
    const cases = [
      () =>
        signup(
          makeRequest("/api/auth/signup", {
            origin: badOrigin,
            json: { email: "a@b.com", password: "password123" },
          }),
        ),
      () =>
        login(
          makeRequest("/api/auth/login", {
            origin: badOrigin,
            json: { email: "a@b.com", password: "password123" },
          }),
        ),
      () =>
        logout(makeRequest("/api/auth/logout", { method: "POST", origin: null })),
      () =>
        confirm(
          makeRequest("/api/auth/confirm", {
            origin: badOrigin,
            json: { tokenHash: "tok" },
          }),
        ),
      () =>
        forgot(
          makeRequest("/api/auth/forgot", {
            origin: badOrigin,
            json: { email: "a@b.com" },
          }),
        ),
      () =>
        reset(
          makeRequest("/api/auth/reset", {
            origin: badOrigin,
            json: { tokenHash: "tok", password: "newpassword123" },
          }),
        ),
      () =>
        resend(
          makeRequest("/api/auth/resend", {
            origin: badOrigin,
            json: { email: "a@b.com" },
          }),
        ),
    ];

    for (const run of cases) {
      const res = await run();
      expect(res.status).toBe(403);
      const body = await res.json();
      expect(body.error.code).toBe("INVALID_ORIGIN");
    }
  });

  describe("signup", () => {
    it.each(["false", undefined, "invalid"])("blocks unless signups are explicitly enabled (%s)", async (flag) => {
      await withEnv({ SIGNUPS_ENABLED: flag }, async () => {
        const res = await signup(
          makeRequest("/api/auth/signup", {
            json: { email: "student@moku.test", password: "password123" },
          }),
        );
        expect(res.status).toBe(403);
        expect((await res.json()).error.code).toBe("SIGNUPS_DISABLED");
      });
    });

    it("returns 503 AUTH_UNAVAILABLE on hosted env without Turnstile", async () => {
      await withEnv(
        {
          SIGNUPS_ENABLED: "true",
          VERCEL_ENV: "production",
          NEXT_PUBLIC_TURNSTILE_SITE_KEY: undefined,
        },
        async () => {
          const res = await signup(
            makeRequest("/api/auth/signup", {
              json: { email: "student@moku.test", password: "password123" },
            }),
          );
          expect(res.status).toBe(503);
          expect((await res.json()).error.code).toBe("AUTH_UNAVAILABLE");
        },
      );
    });

    it("requires captchaToken when Turnstile is enabled", async () => {
      await withEnv(
        {
          SIGNUPS_ENABLED: "true",
          NEXT_PUBLIC_TURNSTILE_SITE_KEY: "0x4AAA",
        },
        async () => {
          const res = await signup(
            makeRequest("/api/auth/signup", {
              json: { email: "student@moku.test", password: "password123" },
            }),
          );
          expect(res.status).toBe(400);
          expect((await res.json()).error.code).toBe("CAPTCHA_REQUIRED");
        },
      );
    });

    it("swallows user_already_exists and returns 202 confirmationRequired", async () => {
      await withEnv(
        {
          SIGNUPS_ENABLED: "true",
          VERCEL_ENV: undefined,
          NEXT_PUBLIC_TURNSTILE_SITE_KEY: undefined,
        },
        async () => {
          mockAuth.auth.signUp.mockResolvedValueOnce({
            data: { user: null as never, session: null },
            error: makeAuthError("User already registered", {
              code: "user_already_exists",
              status: 422,
            }),
          });
          const res = await signup(
            makeRequest("/api/auth/signup", {
              json: { email: "Existing@Moku.Test", password: "password123" },
            }),
          );
          expect(res.status).toBe(202);
          expect(await res.json()).toEqual({ confirmationRequired: true });
          expect(limitMock).toHaveBeenCalledWith(
            expect.any(Request),
            "auth",
            "existing@moku.test",
          );
        },
      );
    });

    it("signs out locally and returns 503 if signUp returns an active session", async () => {
      await withEnv(
        {
          SIGNUPS_ENABLED: "true",
          VERCEL_ENV: undefined,
          NEXT_PUBLIC_TURNSTILE_SITE_KEY: undefined,
        },
        async () => {
          mockAuth.auth.signUp.mockResolvedValueOnce({
            data: { user: makeUser(), session: makeSession() },
            error: null,
          });
          const res = await signup(
            makeRequest("/api/auth/signup", {
              json: { email: "student@moku.test", password: "password123" },
            }),
          );
          expect(mockAuth.auth.signOut).toHaveBeenCalledWith({ scope: "local" });
          expect(res.status).toBe(503);
          expect((await res.json()).error.code).toBe("AUTH_UNAVAILABLE");
        },
      );
    });
  });

  describe("login", () => {
    it("enforces JUDGE_LOGIN_EMAILS when signups are closed without Turnstile", async () => {
      await withEnv(
        {
          SIGNUPS_ENABLED: "false",
          NEXT_PUBLIC_TURNSTILE_SITE_KEY: undefined,
          JUDGE_LOGIN_EMAILS: "judgeA@moku.test, judgeB@moku.test",
        },
        async () => {
          const denied = await login(
            makeRequest("/api/auth/login", {
              json: { email: "stranger@moku.test", password: "password123" },
            }),
          );
          expect(denied.status).toBe(403);
          expect((await denied.json()).error.code).toBe("SIGN_IN_UNAVAILABLE");
          expect(limitMock).toHaveBeenCalledWith(
            expect.any(Request),
            "auth",
            "stranger@moku.test",
          );

          const allowed = await login(
            makeRequest("/api/auth/login", {
              json: { email: "  JUDGEA@moku.test ", password: "password123" },
            }),
          );
          expect(allowed.status).toBe(200);
          expect(await allowed.json()).toEqual({
            user: { id: makeUser().id, email: makeUser().email },
          });
        },
      );
    });

    it("maps invalid_credentials to 401 and unconfirmed/anonymous users to 403", async () => {
      await withEnv(
        {
          SIGNUPS_ENABLED: "true",
          VERCEL_ENV: undefined,
          NEXT_PUBLIC_TURNSTILE_SITE_KEY: undefined,
        },
        async () => {
          mockAuth.auth.signInWithPassword.mockResolvedValueOnce({
            data: { user: null as never, session: null as never },
            error: makeAuthError("Invalid login credentials", {
              code: "invalid_credentials",
              status: 400,
            }),
          });
          const badCreds = await login(
            makeRequest("/api/auth/login", {
              json: { email: "a@moku.test", password: "wrong" },
            }),
          );
          expect(badCreds.status).toBe(401);
          expect((await badCreds.json()).error.code).toBe("INVALID_CREDENTIALS");

          mockAuth.auth.signInWithPassword.mockResolvedValueOnce({
            data: {
              user: makeUser({ email_confirmed_at: undefined }),
              session: makeSession(),
            },
            error: null,
          });
          const unverified = await login(
            makeRequest("/api/auth/login", {
              json: { email: "a@moku.test", password: "password123" },
            }),
          );
          expect(mockAuth.auth.signOut).toHaveBeenCalledWith({ scope: "local" });
          expect(unverified.status).toBe(403);
          expect((await unverified.json()).error.code).toBe("EMAIL_UNVERIFIED");
        },
      );
    });

    it("maps Supabase authError codes consistently", async () => {
      await withEnv(
        {
          SIGNUPS_ENABLED: "true",
          VERCEL_ENV: undefined,
          NEXT_PUBLIC_TURNSTILE_SITE_KEY: undefined,
        },
        async () => {
          const cases: Array<[ReturnType<typeof makeAuthError>, number, string]> = [
            [makeAuthError("bad captcha", { code: "captcha_failed", status: 400 }), 400, "CAPTCHA_FAILED"],
            [makeAuthError("slow down", { status: 429 }), 429, "RATE_LIMITED"],
            [makeAuthError("boom", { status: 502 }), 503, "AUTH_UNAVAILABLE"],
            [makeAuthError("weak", { code: "weak_password", status: 422 }), 400, "WEAK_PASSWORD"],
            [makeAuthError("unconfirmed", { code: "email_not_confirmed", status: 400 }), 403, "EMAIL_UNVERIFIED"],
            [makeAuthError("other", { status: 400 }), 400, "AUTH_FAILED"],
          ];
          for (const [authErr, expectedStatus, expectedCode] of cases) {
            mockAuth.auth.signInWithPassword.mockResolvedValueOnce({
              data: { user: null as never, session: null as never },
              error: authErr,
            });
            const res = await login(
              makeRequest("/api/auth/login", {
                json: { email: "a@moku.test", password: "password123" },
              }),
            );
            expect(res.status).toBe(expectedStatus);
            expect((await res.json()).error.code).toBe(expectedCode);
          }
        },
      );
    });
  });

  describe("confirm, forgot, reset, resend, logout, realtimeToken", () => {
    it("confirms via tokenHash or configured email OTP lengths and rejects invalid confirmation", async () => {
      const okToken = await confirm(
        makeRequest("/api/auth/confirm", { json: { tokenHash: "hash-123" } }),
      );
      expect(okToken.status).toBe(200);
      expect(limitMock).toHaveBeenCalledWith(expect.any(Request), "auth", undefined);

      for (const code of ["123456", "01234567", "0123456789"]) {
        const okCode = await confirm(
          makeRequest("/api/auth/confirm", { json: { email: "user@moku.test", code } }),
        );
        expect(okCode.status).toBe(200);
        expect(limitMock).toHaveBeenCalledWith(expect.any(Request), "auth", "user@moku.test");
        expect(mockAuth.auth.verifyOtp).toHaveBeenLastCalledWith({ type: "email", token: code, email: "user@moku.test" });
      }

      const overlongCode = await confirm(
        makeRequest("/api/auth/confirm", { json: { email: "user@moku.test", code: "01234567890" } }),
      );
      expect((await overlongCode.json()).error.code).toBe("INVALID_INPUT");

      mockAuth.auth.verifyOtp.mockResolvedValueOnce({
        data: { user: null as never, session: null as never },
        error: makeAuthError("expired", { status: 400 }),
      });
      const failed = await confirm(
        makeRequest("/api/auth/confirm", { json: { tokenHash: "expired" } }),
      );
      expect(failed.status).toBe(400);
      expect((await failed.json()).error.code).toBe("INVALID_CONFIRMATION");
    });

    it("forgot swallows user_not_found and returns 202", async () => {
      await withEnv({ VERCEL_ENV: undefined }, async () => {
        mockAuth.auth.resetPasswordForEmail.mockResolvedValueOnce({
          data: {},
          error: makeAuthError("not found", { code: "user_not_found", status: 404 }),
        });
        const res = await forgot(
          makeRequest("/api/auth/forgot", {
            json: { email: "missing@moku.test" },
          }),
        );
        expect(res.status).toBe(202);
        expect(await res.json()).toEqual({ accepted: true });
      });
    });

    it("reset keys rate limit by input.tokenHash, handles invalid recovery, and signs out on success", async () => {
      const res = await reset(
        makeRequest("/api/auth/reset", {
          json: { tokenHash: "recovery-tok-1", password: "new-password-123" },
        }),
      );
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ reset: true });
      expect(limitMock).toHaveBeenCalledWith(
        expect.any(Request),
        "auth",
        "recovery-tok-1",
      );
      expect(mockAuth.auth.updateUser).toHaveBeenCalledWith({
        password: "new-password-123",
      });
      expect(mockAuth.auth.signOut).toHaveBeenCalledWith({ scope: "local" });

      mockAuth.auth.verifyOtp.mockResolvedValueOnce({
        data: { user: null as never, session: null as never },
        error: makeAuthError("expired", { status: 400 }),
      });
      const invalid = await reset(
        makeRequest("/api/auth/reset", {
          json: { tokenHash: "expired-tok", password: "new-password-123" },
        }),
      );
      expect(invalid.status).toBe(400);
      expect((await invalid.json()).error.code).toBe("INVALID_RECOVERY");
    });

    it("discards the temporary recovery session when a password change fails", async () => {
      mockAuth.auth.updateUser.mockResolvedValueOnce({
        data: { user: makeUser() },
        error: makeAuthError("Unable to update password", { status: 400 }),
      });

      const res = await reset(
        makeRequest("/api/auth/reset", { json: { tokenHash: "recovery-tok", password: "new-password-123" } }),
      );

      expect(res.status).toBe(400);
      expect(mockAuth.auth.signOut).toHaveBeenCalledWith({ scope: "local" });
    });

    it("resend respects SIGNUPS_ENABLED=false and swallows user_not_found", async () => {
      await withEnv({ SIGNUPS_ENABLED: "false" }, async () => {
        const closed = await resend(
          makeRequest("/api/auth/resend", { json: { email: "a@moku.test" } }),
        );
        expect(closed.status).toBe(403);
      });

      await withEnv(
        { SIGNUPS_ENABLED: "true", VERCEL_ENV: undefined },
        async () => {
          mockAuth.auth.resend.mockResolvedValueOnce({
            data: { user: null, session: null },
            error: makeAuthError("none", { code: "user_not_found", status: 404 }),
          });
          const res = await resend(
            makeRequest("/api/auth/resend", { json: { email: "a@moku.test" } }),
          );
          expect(res.status).toBe(202);
        },
      );
    });

    it("logout ignores session_not_found and returns signedOut", async () => {
      mockAuth.auth.signOut.mockResolvedValueOnce({
        error: makeAuthError("none", { code: "session_not_found", status: 404 }),
      });
      const res = await logout(makeRequest("/api/auth/logout", { method: "POST" }));
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ signedOut: true });
    });

    it("realtimeToken blocks cross-site fetch, unauthenticated users, and returns accessToken", async () => {
      const crossSite = await realtimeToken(
        makeRequest("/api/auth/realtime-token", {
          headers: { "sec-fetch-site": "cross-site" },
        }),
      );
      expect(crossSite.status).toBe(403);
      expect((await crossSite.json()).error.code).toBe("INVALID_ORIGIN");

      mockAuth.auth.getUser.mockResolvedValueOnce({
        data: { user: null },
        error: null,
      });
      const signedOut = await realtimeToken(
        makeRequest("/api/auth/realtime-token"),
      );
      expect(signedOut.status).toBe(401);
      expect((await signedOut.json()).error.code).toBe("SIGNED_OUT");

      const ok = await realtimeToken(makeRequest("/api/auth/realtime-token"));
      expect(ok.status).toBe(200);
      expect(await ok.json()).toEqual({
        accessToken: "test-access-token",
        expiresAt: 1_900_000_000,
      });
      expect(limitMock).toHaveBeenCalledWith(
        expect.any(Request),
        "read",
        makeUser().id,
      );
    });
  });
});

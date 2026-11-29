import { webcrypto } from "node:crypto";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { HttpError } from "@/lib/moku/server/http";
import { toBase64Url } from "@/lib/moku/dm/crypto";
import { DM_BACKUP_ITERATIONS, DM_VERSION } from "@/lib/moku/dm/types";
import * as authConfirmRoute from "@/app/api/auth/confirm/route";
import * as authForgotRoute from "@/app/api/auth/forgot/route";
import * as authLoginRoute from "@/app/api/auth/login/route";
import * as authLogoutRoute from "@/app/api/auth/logout/route";
import * as authRealtimeRoute from "@/app/api/auth/realtime-token/route";
import * as authResendRoute from "@/app/api/auth/resend/route";
import * as authResetRoute from "@/app/api/auth/reset/route";
import * as authSignupRoute from "@/app/api/auth/signup/route";
import * as discoverRoute from "@/app/api/discover/route";
import * as dmRoute from "@/app/api/dm/route";
import * as feedRoute from "@/app/api/feed/route";
import * as feedPostRoute from "@/app/api/feed/[id]/route";
import * as feedCommentsRoute from "@/app/api/feed/[id]/comments/route";
import * as feedCommentDeleteRoute from "@/app/api/feed/[id]/comments/[commentId]/route";
import * as feedHeartRoute from "@/app/api/feed/[id]/heart/route";
import * as feedImageRoute from "@/app/api/feed/[id]/image/route";
import * as notesRoute from "@/app/api/notes/route";
import * as profileRoute from "@/app/api/profile/route";
import * as profileAvatarRoute from "@/app/api/profile/avatar/route";
import * as profileAvatarImageRoute from "@/app/api/profile/avatar/[id]/route";
import * as studyRoute from "@/app/api/study/route";
import * as studyCardRoute from "@/app/api/study/card/route";
import {
  CLIENT_ID,
  COMMENT_ID,
  createMockAuthClient,
  createMockDb,
  KEY_ID,
  makeComment,
  makePost,
  makeProfileRow,
  makeRequest,
  makeUser,
  PEER_ID,
  PEER_KEY_ID,
  POST_ID,
  REQUEST_ID,
  SESSION_ID,
  THREAD_ID,
  USER_ID,
  withEnv,
} from "./helpers";

let mockDb = createMockDb();
let mockAuth = createMockAuthClient();
const getUserMock = vi.fn();
const requireUserMock = vi.fn();
const limitMock = vi.fn();

vi.mock("server-only", () => ({}));
vi.mock("@/lib/moku/server/auth", () => ({
  authClient: vi.fn(async () => mockAuth),
  recoveryAuthClient: vi.fn(() => mockAuth),
  getUser: () => getUserMock(),
  requireUser: () => requireUserMock(),
}));
vi.mock("@/lib/moku/server/rate-limit", () => ({
  limit: (...args: unknown[]) => limitMock(...args),
}));
vi.mock("@/lib/moku/server/db", async () => {
  const actual = await vi.importActual<typeof import("@/lib/moku/server/db")>(
    "@/lib/moku/server/db",
  );
  return {
    ...actual,
    db: () => mockDb.client,
    rpc: (name: string, args: Record<string, unknown> = {}) =>
      mockDb.client.rpc(name, args).then(({ data, error }) => {
        actual.checkDatabase(error as never);
        return data;
      }),
  };
});

describe("API routes end-to-end contract", () => {
  let validPublicKey: string;
  let validIv: string;
  let validSalt: string;
  let validBackupCipher: string;
  let validMsgCipher: string;

  beforeAll(async () => {
    vi.stubGlobal("crypto", webcrypto);
    const pair = await webcrypto.subtle.generateKey(
      { name: "ECDH", namedCurve: "P-256" },
      true,
      ["deriveBits"],
    );
    validPublicKey = toBase64Url(
      new Uint8Array(await webcrypto.subtle.exportKey("raw", pair.publicKey)),
    );
    validIv = toBase64Url(new Uint8Array(12).fill(1));
    validSalt = toBase64Url(new Uint8Array(16).fill(2));
    validBackupCipher = toBase64Url(new Uint8Array(120).fill(3));
    validMsgCipher = toBase64Url(new Uint8Array(32).fill(4));
  });

  beforeEach(() => {
    vi.clearAllMocks();
    mockDb = createMockDb();
    mockAuth = createMockAuthClient();
    getUserMock.mockResolvedValue(makeUser());
    requireUserMock.mockResolvedValue(makeUser());
    limitMock.mockResolvedValue(undefined);
  });

  it("propagates 429 RATE_LIMITED with Retry-After header", async () => {
    limitMock.mockRejectedValueOnce(
      new HttpError(429, "RATE_LIMITED", "Too many requests.", 17),
    );
    const res = await discoverRoute.GET(makeRequest("/api/discover?q=math"));
    expect(res.status).toBe(429);
    expect(res.headers.get("Retry-After")).toBe("17");
    expect((await res.json()).error.code).toBe("RATE_LIMITED");
  });

  it("wires auth routes (signup, login, confirm, forgot, reset, resend, logout, realtime-token)", async () => {
    await withEnv(
      { SIGNUPS_ENABLED: "true", VERCEL_ENV: undefined, NEXT_PUBLIC_TURNSTILE_SITE_KEY: undefined },
      async () => {
        expect((await authSignupRoute.POST(makeRequest("/api/auth/signup", { json: { email: "a@b.com", password: "password123" } }))).status).toBe(202);
        expect((await authLoginRoute.POST(makeRequest("/api/auth/login", { json: { email: "a@b.com", password: "password123" } }))).status).toBe(200);
        expect((await authConfirmRoute.POST(makeRequest("/api/auth/confirm", { json: { tokenHash: "tok" } }))).status).toBe(200);
        expect((await authForgotRoute.POST(makeRequest("/api/auth/forgot", { json: { email: "a@b.com" } }))).status).toBe(202);
        expect((await authResetRoute.POST(makeRequest("/api/auth/reset", { json: { tokenHash: "tok", password: "password123" } }))).status).toBe(200);
        expect((await authResendRoute.POST(makeRequest("/api/auth/resend", { json: { email: "a@b.com" } }))).status).toBe(202);
        expect((await authLogoutRoute.POST(makeRequest("/api/auth/logout", { method: "POST" }))).status).toBe(200);

        const crossSite = await authRealtimeRoute.GET(
          makeRequest("/api/auth/realtime-token", {
            headers: { "sec-fetch-site": "cross-site" },
          }),
        );
        expect(crossSite.status).toBe(403);
        expect(
          (await authRealtimeRoute.GET(makeRequest("/api/auth/realtime-token"))).status,
        ).toBe(200);
      },
    );
  });

  it("wires study routes (GET/POST /api/study, POST /api/study/card)", async () => {
    requireUserMock.mockRejectedValueOnce(
      new HttpError(401, "SIGNED_OUT", "Sign in."),
    );
    expect((await studyRoute.GET(makeRequest("/api/study"))).status).toBe(401);

    mockDb = createMockDb({
      onFrom: async () => ({ data: makeProfileRow(), error: null }),
      onRpc: async (name) => {
        if (name === "moku_study_state") {
          return { data: { session: null, todaySeconds: 0, istDate: "2026-11-27", serverNow: "2026-11-27T12:00:00Z" }, error: null };
        }
        if (name === "moku_study_command") {
          return { data: { conflict: true, session: null, todaySeconds: 0, istDate: "2026-11-27", serverNow: "2026-11-27T12:00:00Z" }, error: null };
        }
        return { data: null, error: null };
      },
    });

    expect((await studyRoute.GET(makeRequest("/api/study"))).status).toBe(200);
    expect(
      (
        await studyRoute.POST(
          makeRequest("/api/study", {
            origin: "https://evil.example",
            json: { action: "start", mode: "25/5", requestId: REQUEST_ID },
          }),
        )
      ).status,
    ).toBe(403);
    expect(
      (
        await studyRoute.POST(
          makeRequest("/api/study", {
            json: { action: "pause", sessionId: SESSION_ID, revision: 1 },
          }),
        )
      ).status,
    ).toBe(409);
    expect(
      (await studyCardRoute.POST(makeRequest("/api/study/card", { json: {} }))).status,
    ).toBe(409);
  });

  it("wires profile, avatar, feed, heart, comments, notes, discover, and image routes", async () => {
    const profileRow = makeProfileRow({ avatar_path: "avatars/1/a.webp" });
    const post = makePost();
    const comment = makeComment();

    mockDb = createMockDb({
      onFrom: async (call) => {
        if (call.table === "profiles" && call.op === "select") {
          return { data: profileRow, error: null };
        }
        if (call.table === "profiles" && call.op === "upsert") {
          return { data: profileRow, error: null };
        }
        if (call.table === "profiles" && call.op === "update") {
          return { data: makeProfileRow({ avatar_path: null }), error: null };
        }
        if (call.table === "posts" && call.op === "select") {
          return { data: { image_path: "posts/1/img.webp" }, error: null };
        }
        if (call.table === "posts" && call.op === "update") {
          return { data: { id: POST_ID }, error: null };
        }
        if (call.table === "posts" && call.op === "delete") {
          return { data: { image_path: null }, error: null };
        }
        if (call.table === "post_comments" && call.op === "delete") {
          return { data: { id: COMMENT_ID }, error: null };
        }
        return { data: null, error: null };
      },
      onRpc: async (name) => {
        if (name === "moku_feed_filtered" || name === "moku_thread_comments") {
          return { data: [], error: null };
        }
        if (name === "moku_post") return { data: post, error: null };
        if (name === "moku_heart") return { data: { hearted: true, heartCount: 1 }, error: null };
        if (name === "moku_add_reply") return { data: comment, error: null };
        if (name === "moku_notes" || name === "moku_directory" || name === "moku_hidden_members") return { data: [], error: null };
        if (name === "moku_save_note") return { data: { id: USER_ID }, error: null };
        return { data: null, error: null };
      },
    });
    mockDb.bucket.download.mockResolvedValue({
      data: new Blob([new Uint8Array([82, 73, 70, 70])], { type: "image/webp" }),
      error: null,
    });

    const idCtx = { params: Promise.resolve({ id: POST_ID }) };
    const userIdCtx = { params: Promise.resolve({ id: USER_ID }) };
    const commentCtx = {
      params: Promise.resolve({ id: POST_ID, commentId: COMMENT_ID }),
    };

    expect((await profileRoute.GET(makeRequest("/api/profile"))).status).toBe(200);
    expect(
      (
        await profileRoute.PATCH(
          makeRequest("/api/profile", {
            method: "PATCH",
            json: { username: "valid_user", displayName: "Valid" },
          }),
        )
      ).status,
    ).toBe(200);
    expect(
      (await profileAvatarRoute.DELETE(makeRequest("/api/profile/avatar", { method: "DELETE" }))).status,
    ).toBe(200);
    expect(
      (await profileAvatarImageRoute.GET(makeRequest(`/api/profile/avatar/${USER_ID}`), userIdCtx)).status,
    ).toBe(200);

    expect((await feedRoute.GET(makeRequest("/api/feed"))).status).toBe(200);
    expect(
      (await feedRoute.POST(makeRequest("/api/feed", { json: { text: "Hello" } }))).status,
    ).toBe(201);
    expect((await feedPostRoute.GET(makeRequest(`/api/feed/${POST_ID}`), idCtx)).status).toBe(200);
    expect(
      (await feedPostRoute.PATCH(makeRequest(`/api/feed/${POST_ID}`, { method: "PATCH", json: { text: "Edited" } }), idCtx)).status,
    ).toBe(200);
    expect(
      (await feedPostRoute.DELETE(makeRequest(`/api/feed/${POST_ID}`, { method: "DELETE" }), idCtx)).status,
    ).toBe(200);
    expect((await feedImageRoute.GET(makeRequest(`/api/feed/${POST_ID}/image`), idCtx)).status).toBe(200);
    expect(
      (await feedHeartRoute.PUT(makeRequest(`/api/feed/${POST_ID}/heart`, { method: "PUT" }), idCtx)).status,
    ).toBe(200);
    expect(
      (await feedHeartRoute.DELETE(makeRequest(`/api/feed/${POST_ID}/heart`, { method: "DELETE" }), idCtx)).status,
    ).toBe(200);
    expect(
      (await feedCommentsRoute.GET(makeRequest(`/api/feed/${POST_ID}/comments`), idCtx)).status,
    ).toBe(200);
    expect(
      (await feedCommentsRoute.POST(makeRequest(`/api/feed/${POST_ID}/comments`, { json: { text: "Nice" } }), idCtx)).status,
    ).toBe(201);
    expect(
      (await feedCommentDeleteRoute.DELETE(makeRequest(`/api/feed/${POST_ID}/comments/${COMMENT_ID}`, { method: "DELETE" }), commentCtx)).status,
    ).toBe(200);

    expect((await notesRoute.GET(makeRequest("/api/notes"))).status).toBe(200);
    expect(
      (await notesRoute.PUT(makeRequest("/api/notes", { method: "PUT", json: { text: "Focus" } }))).status,
    ).toBe(200);
    expect(
      (await notesRoute.DELETE(makeRequest("/api/notes", { method: "DELETE" }))).status,
    ).toBe(200);
    expect((await discoverRoute.GET(makeRequest("/api/discover?q=ma"))).status).toBe(200);
  });

  it("wires /api/dm GET and POST actions with DM_ENABLED gate", async () => {
    await withEnv({ DM_ENABLED: "false" }, async () => {
      const disabled = await dmRoute.GET(makeRequest("/api/dm?resource=threads"));
      expect(disabled.status).toBe(404);
    });

    await withEnv({ DM_ENABLED: "true" }, async () => {
      expect(
        (await dmRoute.GET(makeRequest("/api/dm?resource=unknown"))).status,
      ).toBe(400);
      expect(
        (await dmRoute.POST(makeRequest("/api/dm", { json: { action: "unknown" } }))).status,
      ).toBe(400);

      mockDb = createMockDb({
        onFrom: async (call) => {
          if (call.table === "dm_threads" && call.mode === "maybeSingle") {
            return { data: { id: THREAD_ID }, error: null };
          }
          if (call.table === "dm_threads") return { data: [], error: null };
          if (call.table === "dm_messages") return { data: [], error: null };
          if (call.table === "profiles") {
            return {
              data: [{ id: PEER_ID, username: "peer_one", display_name: "Peer" }],
              error: null,
            };
          }
          if (call.table === "dm_identities" && call.op === "select") {
            return {
              data: [{ user_id: PEER_ID, key_id: PEER_KEY_ID, public_key: validPublicKey }],
              error: null,
            };
          }
          return { data: null, error: null };
        },
        onRpc: async (name) => {
          if (name === "moku_dm_summaries") return { data: { [THREAD_ID]: { unread: 0 } }, error: null };
          if (name === "moku_start_dm") {
            return {
              data: { id: THREAD_ID, user_a: USER_ID, user_b: PEER_ID, last_message_at: null },
              error: null,
            };
          }
          return {
            data: {
              thread_id: THREAD_ID,
              seq: 1,
              client_id: CLIENT_ID,
              sender_id: USER_ID,
              recipient_id: PEER_ID,
              sender_key_id: KEY_ID,
              recipient_key_id: PEER_KEY_ID,
              iv: validIv,
              ciphertext: validMsgCipher,
              created_at: "2026-11-27T12:00:00Z",
            },
            error: null,
          };
        },
      });

      expect((await dmRoute.GET(makeRequest("/api/dm?resource=threads"))).status).toBe(200);
      expect(
        (await dmRoute.GET(makeRequest(`/api/dm?resource=messages&threadId=${THREAD_ID}`))).status,
      ).toBe(200);

      const setupRes = await dmRoute.POST(
        makeRequest("/api/dm", {
          json: {
            action: "setup",
            identity: {
              userId: USER_ID,
              keyId: KEY_ID,
              publicKey: validPublicKey,
              version: DM_VERSION,
              backup: {
                ciphertext: validBackupCipher,
                iv: validIv,
                salt: validSalt,
                iterations: DM_BACKUP_ITERATIONS,
              },
            },
          },
        }),
      );
      expect(setupRes.status).toBe(200);

      const startRes = await dmRoute.POST(
        makeRequest("/api/dm", { json: { action: "start", peerId: PEER_ID } }),
      );
      expect(startRes.status).toBe(200);

      const sendRes = await dmRoute.POST(
        makeRequest("/api/dm", {
          json: {
            action: "send",
            envelope: {
              version: DM_VERSION,
              senderId: USER_ID,
              threadId: THREAD_ID,
              clientId: CLIENT_ID,
              recipientId: PEER_ID,
              senderKeyId: KEY_ID,
              recipientKeyId: PEER_KEY_ID,
              iv: validIv,
              ciphertext: validMsgCipher,
            },
          },
        }),
      );
      expect(sendRes.status).toBe(200);
    });
  });
});

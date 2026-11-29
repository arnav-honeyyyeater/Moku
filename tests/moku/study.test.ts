import { beforeEach, describe, expect, it, vi } from "vitest";
import { HttpError } from "@/lib/moku/server/http";
import {
  commandStudy,
  publishStudyCard,
  readStudy,
} from "@/lib/moku/server/study";
import {
  makeProfile,
  makeRequest,
  makeUser,
  REQUEST_ID,
  SESSION_ID,
  USER_ID,
} from "./helpers";

const requireMemberMock = vi.fn();
const limitMock = vi.fn();
const rpcMock = vi.fn();

vi.mock("server-only", () => ({}));
vi.mock("@/lib/moku/server/profile", () => ({
  requireMember: () => requireMemberMock(),
}));
vi.mock("@/lib/moku/server/rate-limit", () => ({
  limit: (...args: unknown[]) => limitMock(...args),
}));
vi.mock("@/lib/moku/server/db", () => ({
  rpc: (...args: unknown[]) => rpcMock(...args),
}));

describe("study server", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    requireMemberMock.mockResolvedValue({
      user: makeUser(),
      profile: makeProfile(),
    });
    limitMock.mockResolvedValue(undefined);
  });

  describe("readStudy", () => {
    it("returns 401 when signed out and 403 when profile is missing", async () => {
      requireMemberMock.mockRejectedValueOnce(
        new HttpError(401, "SIGNED_OUT", "Sign in to continue."),
      );
      const unauth = await readStudy(makeRequest("/api/study"));
      expect(unauth.status).toBe(401);
      expect((await unauth.json()).error.code).toBe("SIGNED_OUT");

      requireMemberMock.mockRejectedValueOnce(
        new HttpError(403, "PROFILE_REQUIRED", "Set up your profile."),
      );
      const noProfile = await readStudy(makeRequest("/api/study"));
      expect(noProfile.status).toBe(403);
      expect((await noProfile.json()).error.code).toBe("PROFILE_REQUIRED");
    });

    it("reads study state via moku_study_state", async () => {
      const state = {
        session: null,
        todaySeconds: 1500,
        istDate: "2026-11-27",
        serverNow: "2026-11-27T12:00:00.000Z",
      };
      rpcMock.mockResolvedValueOnce(state);
      const res = await readStudy(makeRequest("/api/study"));
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual(state);
      expect(rpcMock).toHaveBeenCalledWith("moku_study_state", {
        p_actor: USER_ID,
      });
    });
  });

  describe("commandStudy", () => {
    it("enforces same-origin and validates Zod inputs", async () => {
      const badOrigin = await commandStudy(
        makeRequest("/api/study", {
          origin: "https://evil.example",
          json: { action: "start", mode: "25/5", requestId: REQUEST_ID },
        }),
      );
      expect(badOrigin.status).toBe(403);

      const badMode = await commandStudy(
        makeRequest("/api/study", {
          json: { action: "start", mode: "121/15", requestId: REQUEST_ID },
        }),
      );
      expect(badMode.status).toBe(400);
      expect((await badMode.json()).error.code).toBe("INVALID_INPUT");

      const badReqId = await commandStudy(
        makeRequest("/api/study", {
          json: { action: "start", mode: "25/5", requestId: "not-a-uuid" },
        }),
      );
      expect(badReqId.status).toBe(400);

      const badRev = await commandStudy(
        makeRequest("/api/study", {
          json: { action: "pause", sessionId: SESSION_ID, revision: 0 },
        }),
      );
      expect(badRev.status).toBe(400);
    });

    it("defaults blank/null start topic to 'Focus session' and passes idempotent requestId", async () => {
      rpcMock.mockResolvedValueOnce({
        conflict: false,
        session: { id: SESSION_ID, revision: 1 },
      });
      const res = await commandStudy(
        makeRequest("/api/study", {
          json: {
            action: "start",
            mode: "50/10",
            topic: "   ",
            requestId: REQUEST_ID,
          },
        }),
      );
      expect(res.status).toBe(200);
      expect(rpcMock).toHaveBeenCalledWith("moku_study_command", {
        p_actor: USER_ID,
        p_action: "start",
        p_mode: "50/10",
        p_topic: "Focus session",
        p_request: REQUEST_ID,
      });
    });

    it("forwards pause/resume/end commands and returns 409 TIMER_CHANGED on stale revision conflict", async () => {
      for (const action of ["pause", "resume", "end"] as const) {
        rpcMock.mockResolvedValueOnce({ conflict: false, session: null });
        const ok = await commandStudy(
          makeRequest("/api/study", {
            json: { action, sessionId: SESSION_ID, revision: 3 },
          }),
        );
        expect(ok.status).toBe(200);
        expect(rpcMock).toHaveBeenLastCalledWith("moku_study_command", {
          p_actor: USER_ID,
          p_action: action,
          p_session: SESSION_ID,
          p_revision: 3,
        });
      }

      const refreshed = {
        conflict: true,
        session: { id: SESSION_ID, revision: 4, status: "paused" },
        todaySeconds: 1500,
        istDate: "2026-11-27",
        serverNow: "2026-11-27T12:10:00.000Z",
      };
      rpcMock.mockResolvedValueOnce(refreshed);
      const conflict = await commandStudy(
        makeRequest("/api/study", {
          json: { action: "pause", sessionId: SESSION_ID, revision: 2 },
        }),
      );
      expect(conflict.status).toBe(409);
      const body = await conflict.json();
      expect(body.error.code).toBe("TIMER_CHANGED");
      expect(body.session).toEqual(refreshed.session);
      expect(body.todaySeconds).toBe(1500);
    });
  });

  describe("publishStudyCard", () => {
    it("returns 409 NO_STUDY_TIME when moku_study_card returns null", async () => {
      rpcMock.mockResolvedValueOnce(null);
      const res = await publishStudyCard(
        makeRequest("/api/study/card", { json: {} }),
      );
      expect(res.status).toBe(409);
      expect((await res.json()).error.code).toBe("NO_STUDY_TIME");
    });

    it("rejects labels longer than 60 Unicode codepoints and publishes valid cards", async () => {
      const tooLong = "😀".repeat(61);
      const invalid = await publishStudyCard(
        makeRequest("/api/study/card", { json: { label: tooLong } }),
      );
      expect(invalid.status).toBe(400);
      expect((await invalid.json()).error.code).toBe("INVALID_INPUT");

      const post = { id: "post-card-1", kind: "study_card", studyLabel: "Algorithms" };
      rpcMock.mockResolvedValueOnce(post);
      const valid = await publishStudyCard(
        makeRequest("/api/study/card", { json: { label: "  Algorithms  " } }),
      );
      expect(valid.status).toBe(200);
      expect(await valid.json()).toEqual({ post });
      expect(rpcMock).toHaveBeenCalledWith("moku_study_card", {
        p_actor: USER_ID,
        p_label: "Algorithms",
      });
    });
  });
});

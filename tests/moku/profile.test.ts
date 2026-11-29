import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  profileDto,
  readProfile,
  saveProfile,
} from "@/lib/moku/server/profile";
import {
  createMockDb,
  makeProfileRow,
  makeRequest,
  makeUser,
  PEER_ID,
  USER_ID,
} from "./helpers";

const requireUserMock = vi.fn();
const limitMock = vi.fn();
let mockDb = createMockDb();

vi.mock("server-only", () => ({}));
vi.mock("@/lib/moku/server/auth", () => ({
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
    rpc: (name: string, args: Record<string, unknown>) => mockDb.client.rpc(name, args).then(({ data }) => data),
  };
});

describe("profile server", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    requireUserMock.mockResolvedValue(makeUser());
    limitMock.mockResolvedValue(undefined);
    mockDb = createMockDb();
  });

  it("maps profileDto avatarUrl from avatar_path", () => {
    const withAvatar = profileDto(
      makeProfileRow({ avatar_path: "avatars/u/pic.webp" }),
    );
    expect(withAvatar.avatarUrl).toBe(
      `/api/profile/avatar/${USER_ID}?v=avatars/u/pic.webp`,
    );

    const withoutAvatar = profileDto(makeProfileRow({ avatar_path: null }));
    expect(withoutAvatar.avatarUrl).toBeNull();
  });

  describe("readProfile", () => {
    it("returns null for self before onboarding", async () => {
      mockDb = createMockDb({
        onFrom: async () => ({ data: null, error: null }),
      });
      const res = await readProfile(makeRequest("/api/profile"));
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ profile: null });
    });

    it("validates ?username and ?id formats and returns 404 when missing", async () => {
      const badUsername = await readProfile(
        makeRequest("/api/profile?username=ab"),
      );
      expect(badUsername.status).toBe(400);
      expect((await badUsername.json()).error.code).toBe("INVALID_INPUT");

      const badId = await readProfile(
        makeRequest("/api/profile?id=not-a-uuid"),
      );
      expect(badId.status).toBe(400);
      expect((await badId.json()).error.code).toBe("INVALID_INPUT");

      mockDb = createMockDb({
        onFrom: async () => ({ data: null, error: null }),
      });
      const missing = await readProfile(
        makeRequest(`/api/profile?id=${PEER_ID}`),
      );
      expect(missing.status).toBe(404);
      expect((await missing.json()).error.code).toBe("NOT_FOUND");
    });

    it("normalizes ?username lookup and returns DTO", async () => {
      const row = makeProfileRow({ id: PEER_ID, username: "alice_dev" });
      mockDb = createMockDb({
        onFrom: async () => ({ data: row, error: null }),
      });
      const res = await readProfile(
        makeRequest("/api/profile?username=%20ALICE_DEV%20"),
      );
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ profile: profileDto(row), relationship: null });
      expect(mockDb.fromCalls[0].filters).toContainEqual({
        op: "eq",
        args: ["username", "alice_dev"],
      });
    });
  });

  describe("saveProfile", () => {
    it("enforces same-origin", async () => {
      const res = await saveProfile(
        makeRequest("/api/profile", {
          method: "PATCH",
          origin: "https://evil.example",
          json: { username: "valid_user", displayName: "Valid" },
        }),
      );
      expect(res.status).toBe(403);
    });

    it("normalizes username, collapses tag whitespace, dedupes case-insensitively, and upserts", async () => {
      mockDb = createMockDb({
        onFrom: async (call) => ({
          data: makeProfileRow({
            username: "study_pro",
            display_name: "Study Pro",
            bio: "Focus",
            study_tags: (call.payload as { study_tags: string[] }).study_tags,
          }),
          error: null,
        }),
      });

      const res = await saveProfile(
        makeRequest("/api/profile", {
          method: "PATCH",
          json: {
            username: "  Study_Pro  ",
            displayName: "  Study Pro  ",
            bio: " Focus ",
            studyTags: [
              "  Linear   Algebra ",
              "linear algebra",
              "Compilers",
              "COMPILERS",
            ],
          },
        }),
      );

      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.profile.username).toBe("study_pro");
      expect(body.profile.studyTags).toEqual(["Linear Algebra", "Compilers"]);
    });

    it("rejects >8 studyTags or >32-codepoint tags and maps 23505 to 409 USERNAME_TAKEN", async () => {
      const tooManyTags = await saveProfile(
        makeRequest("/api/profile", {
          method: "PATCH",
          json: {
            username: "study_pro",
            displayName: "Study Pro",
            studyTags: ["1", "2", "3", "4", "5", "6", "7", "8", "9"],
          },
        }),
      );
      expect(tooManyTags.status).toBe(400);

      const longTag = await saveProfile(
        makeRequest("/api/profile", {
          method: "PATCH",
          json: {
            username: "study_pro",
            displayName: "Study Pro",
            studyTags: ["a".repeat(33)],
          },
        }),
      );
      expect(longTag.status).toBe(400);

      mockDb = createMockDb({
        onFrom: async () => ({
          data: null,
          error: { code: "23505", message: "duplicate key" },
        }),
      });
      const taken = await saveProfile(
        makeRequest("/api/profile", {
          method: "PATCH",
          json: { username: "taken_name", displayName: "Study Pro" },
        }),
      );
      expect(taken.status).toBe(409);
      expect((await taken.json()).error.code).toBe("USERNAME_TAKEN");
    });
  });
});

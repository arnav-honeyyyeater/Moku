import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  addHeart,
  avatarImage,
  createAvatar,
  createComment,
  createPost,
  deleteAvatar,
  deleteComment,
  deleteNote,
  deletePost,
  discover,
  postImage,
  readComments,
  readFeed,
  readNotes,
  readPost,
  removeHeart,
  saveNote,
  updatePost,
} from "@/lib/moku/server/social";
import {
  COMMENT_ID,
  createMockDb,
  makeComment,
  makePost,
  makeProfile,
  makeProfileRow,
  makeRequest,
  makeUser,
  POST_ID,
  USER_ID,
} from "./helpers";

const requireUserMock = vi.fn();
const requireMemberMock = vi.fn();
const limitMock = vi.fn();
const multipartMock = vi.fn();
const saveImageMock = vi.fn();
const removeImageMock = vi.fn();
const serveImageMock = vi.fn();
let mockDb = createMockDb();

vi.mock("server-only", () => ({}));
vi.mock("@/lib/moku/server/auth", () => ({
  requireUser: () => requireUserMock(),
}));
vi.mock("@/lib/moku/server/profile", async () => {
  const actual = await vi.importActual<typeof import("@/lib/moku/server/profile")>(
    "@/lib/moku/server/profile",
  );
  return {
    ...actual,
    requireMember: () => requireMemberMock(),
  };
});
vi.mock("@/lib/moku/server/rate-limit", () => ({
  limit: (...args: unknown[]) => limitMock(...args),
}));
vi.mock("@/lib/moku/server/media", () => ({
  multipart: (...args: unknown[]) => multipartMock(...args),
  saveImage: (...args: unknown[]) => saveImageMock(...args),
  removeImage: (...args: unknown[]) => removeImageMock(...args),
  serveImage: (...args: unknown[]) => serveImageMock(...args),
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

describe("social server", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    requireUserMock.mockResolvedValue(makeUser());
    requireMemberMock.mockResolvedValue({
      user: makeUser(),
      profile: makeProfile(),
    });
    limitMock.mockResolvedValue(undefined);
    removeImageMock.mockResolvedValue(undefined);
    serveImageMock.mockResolvedValue(new Response(new Uint8Array([1, 2])));
    mockDb = createMockDb();
  });

  describe("pagination (readFeed & readComments)", () => {
    it("computes nextCursor only when rows exceed limit and decodes cursor on next page", async () => {
      const p1 = makePost({ id: POST_ID, createdAt: "2026-11-27T12:02:00.000Z" });
      const p2 = makePost({
        id: "33333333-3333-4333-8333-333333333334",
        createdAt: "2026-11-27T12:01:00.000Z",
      });
      const p3 = makePost({
        id: "33333333-3333-4333-8333-333333333335",
        createdAt: "2026-11-27T12:00:00.000Z",
      });

      mockDb = createMockDb({
        onRpc: async () => ({ data: [p1, p2, p3], error: null }),
      });

      const first = await readFeed(makeRequest("/api/feed?limit=2"));
      expect(first.status).toBe(200);
      const firstBody = await first.json();
      expect(firstBody.items).toHaveLength(2);
      expect(typeof firstBody.nextCursor).toBe("string");
      expect(mockDb.rpcCalls[0].args).toEqual({
        p_actor: USER_ID,
        p_limit: 3,
        p_filter: "all",
        p_author: null,
        p_tag: null,
      });

      mockDb = createMockDb({
        onRpc: async () => ({ data: [p3], error: null }),
      });
      const second = await readFeed(
        makeRequest(
          `/api/feed?limit=2&cursor=${encodeURIComponent(firstBody.nextCursor)}`,
        ),
      );
      expect(second.status).toBe(200);
      const secondBody = await second.json();
      expect(secondBody.items).toHaveLength(1);
      expect(secondBody.nextCursor).toBeNull();
      expect(mockDb.rpcCalls[0].args).toEqual({
        p_actor: USER_ID,
        p_limit: 3,
        p_filter: "all",
        p_author: null,
        p_tag: null,
        p_before: "2026-11-27T12:01:00.000Z",
        p_before_id: "33333333-3333-4333-8333-333333333334",
      });
    });

    it("rejects malformed cursors and out-of-range limits", async () => {
      const badCursor = await readFeed(makeRequest("/api/feed?cursor=bad!cursor"));
      expect(badCursor.status).toBe(400);
      expect((await badCursor.json()).error.code).toBe("INVALID_CURSOR");

      const badTuple = Buffer.from(JSON.stringify(["not-a-date", "bad"])).toString(
        "base64url",
      );
      const badPayload = await readComments(
        makeRequest(`/api/feed/${POST_ID}/comments?cursor=${badTuple}`),
        { params: Promise.resolve({ id: POST_ID }) },
      );
      expect(badPayload.status).toBe(400);
      expect((await badPayload.json()).error.code).toBe("INVALID_CURSOR");

      const badLimit = await readFeed(makeRequest("/api/feed?limit=51"));
      expect(badLimit.status).toBe(400);
    });
  });

  describe("posts (createPost, readPost, updatePost, deletePost, postImage)", () => {
    it("rejects empty text without image and creates JSON text post", async () => {
      const empty = await createPost(
        makeRequest("/api/feed", { json: { text: "   " } }),
      );
      expect(empty.status).toBe(400);
      expect((await empty.json()).error.code).toBe("INVALID_INPUT");

      const created = makePost({ text: "Finished calculus" });
      mockDb = createMockDb({
        onFrom: async () => ({ data: null, error: null }),
        onRpc: async () => ({ data: created, error: null }),
      });

      const res = await createPost(
        makeRequest("/api/feed", { json: { text: "  Finished calculus  " } }),
      );
      expect(res.status).toBe(201);
      expect(await res.json()).toEqual({ post: created });
      expect(limitMock).toHaveBeenCalledWith(expect.any(Request), "write", USER_ID);
    });

    it("uploads multipart image with image bucket and cleans up uploaded image if DB insert fails", async () => {
      const form = new FormData();
      form.append("text", "Desk setup");
      form.append("image", new Blob(["x"], { type: "image/png" }));
      multipartMock.mockResolvedValueOnce(form);
      saveImageMock.mockResolvedValueOnce("posts/new/pic.webp");

      mockDb = createMockDb({
        onFrom: async (call) => {
          if (call.op === "insert") {
            return { data: null, error: { code: "23514", message: "check" } };
          }
          // Cleanup check: row does not exist
          return { data: null, error: null };
        },
      });

      const res = await createPost(
        makeRequest("/api/feed", {
          method: "POST",
          headers: {
            "content-type": "multipart/form-data; boundary=xyz",
          },
          body: "ignored",
        }),
      );
      expect(res.status).toBe(400);
      expect(limitMock).toHaveBeenCalledWith(expect.any(Request), "image", USER_ID);
      expect(removeImageMock).toHaveBeenCalledWith("posts/new/pic.webp");
    });

    it("readPost returns 404 when post is missing", async () => {
      mockDb = createMockDb({ onRpc: async () => ({ data: null, error: null }) });
      const res = await readPost(makeRequest(`/api/feed/${POST_ID}`), {
        params: Promise.resolve({ id: POST_ID }),
      });
      expect(res.status).toBe(404);
    });

    it("updatePost guards empty text on text-only posts, updates owned post, and returns 404 otherwise", async () => {
      const updated = makePost({ text: "Edited text" });
      mockDb = createMockDb({
        onFrom: async () => ({ data: { id: POST_ID }, error: null }),
        onRpc: async () => ({ data: updated, error: null }),
      });

      const clearText = await updatePost(
        makeRequest(`/api/feed/${POST_ID}`, {
          method: "PATCH",
          json: { text: "" },
        }),
        { params: Promise.resolve({ id: POST_ID }) },
      );
      expect(clearText.status).toBe(200);
      expect(mockDb.fromCalls[0].filters).toContainEqual({
        op: "not",
        args: ["image_path", "is", null],
      });

      mockDb = createMockDb({
        onFrom: async () => ({ data: null, error: null }),
      });
      const notFound = await updatePost(
        makeRequest(`/api/feed/${POST_ID}`, {
          method: "PATCH",
          json: { text: "Updated" },
        }),
        { params: Promise.resolve({ id: POST_ID }) },
      );
      expect(notFound.status).toBe(404);
    });

    it("deletePost removes image on success and returns 404 when missing", async () => {
      mockDb = createMockDb({
        onFrom: async () => ({ data: { image_path: "posts/1/a.webp" }, error: null }),
      });
      const ok = await deletePost(
        makeRequest(`/api/feed/${POST_ID}`, { method: "DELETE" }),
        { params: Promise.resolve({ id: POST_ID }) },
      );
      expect(ok.status).toBe(200);
      expect(await ok.json()).toEqual({ deleted: true });
      expect(removeImageMock).toHaveBeenCalledWith("posts/1/a.webp");

      mockDb = createMockDb({
        onFrom: async () => ({ data: null, error: null }),
      });
      const missing = await deletePost(
        makeRequest(`/api/feed/${POST_ID}`, { method: "DELETE" }),
        { params: Promise.resolve({ id: POST_ID }) },
      );
      expect(missing.status).toBe(404);
    });

    it("postImage delegates image_path to serveImage", async () => {
      mockDb = createMockDb({
        onFrom: async () => ({ data: { image_path: "posts/1/pic.webp" }, error: null }),
      });
      const res = await postImage(makeRequest(`/api/feed/${POST_ID}/image`), {
        params: Promise.resolve({ id: POST_ID }),
      });
      expect(res.status).toBe(200);
      expect(serveImageMock).toHaveBeenCalledWith("posts/1/pic.webp");
    });
  });

  describe("hearts, comments, discover, notes, avatars", () => {
    it("toggles hearts via moku_heart", async () => {
      mockDb = createMockDb({
        onRpc: async () => ({ data: { hearted: true, heartCount: 3 }, error: null }),
      });
      const add = await addHeart(
        makeRequest(`/api/feed/${POST_ID}/heart`, { method: "PUT" }),
        { params: Promise.resolve({ id: POST_ID }) },
      );
      expect(add.status).toBe(200);
      expect(await add.json()).toEqual({ hearted: true, heartCount: 3 });

      mockDb = createMockDb({
        onRpc: async () => ({ data: { hearted: false, heartCount: 2 }, error: null }),
      });
      const rem = await removeHeart(
        makeRequest(`/api/feed/${POST_ID}/heart`, { method: "DELETE" }),
        { params: Promise.resolve({ id: POST_ID }) },
      );
      expect(rem.status).toBe(200);
      expect(mockDb.rpcCalls[0].args).toEqual({
        p_actor: USER_ID,
        p_post: POST_ID,
        p_hearted: false,
      });
    });

    it("creates and deletes comments with ownership and validation checks", async () => {
      const empty = await createComment(
        makeRequest(`/api/feed/${POST_ID}/comments`, { json: { text: "  " } }),
        { params: Promise.resolve({ id: POST_ID }) },
      );
      expect(empty.status).toBe(400);

      const comment = makeComment();
      mockDb = createMockDb({
        onRpc: async () => ({ data: comment, error: null }),
      });
      const created = await createComment(
        makeRequest(`/api/feed/${POST_ID}/comments`, {
          json: { text: "Keep going!" },
        }),
        { params: Promise.resolve({ id: POST_ID }) },
      );
      expect(created.status).toBe(201);
      expect(await created.json()).toEqual({ comment });

      mockDb = createMockDb({
        onFrom: async () => ({ data: null, error: null }),
      });
      const notFound = await deleteComment(
        makeRequest(`/api/feed/${POST_ID}/comments/${COMMENT_ID}`, {
          method: "DELETE",
        }),
        { params: Promise.resolve({ id: POST_ID, commentId: COMMENT_ID }) },
      );
      expect(notFound.status).toBe(404);

      mockDb = createMockDb({
        onFrom: async () => ({ data: { id: COMMENT_ID }, error: null }),
      });
      const deleted = await deleteComment(
        makeRequest(`/api/feed/${POST_ID}/comments/${COMMENT_ID}`, {
          method: "DELETE",
        }),
        { params: Promise.resolve({ id: POST_ID, commentId: COMMENT_ID }) },
      );
      expect(deleted.status).toBe(200);
      expect(await deleted.json()).toEqual({ deleted: true });
    });

    it("discover short-circuits 1-char queries without RPC and queries 0 or 2+ chars", async () => {
      const oneChar = await discover(makeRequest("/api/discover?q=a"));
      expect(oneChar.status).toBe(200);
      expect(await oneChar.json()).toEqual({ items: [] });
      expect(mockDb.rpcCalls).toHaveLength(0);

      mockDb = createMockDb({
        onRpc: async () => ({ data: [{ profile: makeProfile(), live: null }], error: null }),
      });
      const twoChars = await discover(makeRequest("/api/discover?q=al"));
      expect(twoChars.status).toBe(200);
      expect(mockDb.rpcCalls[0]).toEqual({
        name: "moku_directory",
        args: { p_actor: USER_ID, p_query: "al" },
      });
    });

    it("reads, saves (max 60 chars), and deletes notes", async () => {
      mockDb = createMockDb({ onRpc: async () => ({ data: [], error: null }) });
      const list = await readNotes(makeRequest("/api/notes"));
      expect(list.status).toBe(200);

      const tooLong = await saveNote(
        makeRequest("/api/notes", {
          method: "PUT",
          json: { text: "x".repeat(61) },
        }),
      );
      expect(tooLong.status).toBe(400);

      mockDb = createMockDb({
        onRpc: async () => ({ data: { id: USER_ID, text: "Quiz prep" }, error: null }),
      });
      const saved = await saveNote(
        makeRequest("/api/notes", {
          method: "PUT",
          json: { text: "Quiz prep" },
        }),
      );
      expect(saved.status).toBe(200);

      const deleted = await deleteNote(
        makeRequest("/api/notes", { method: "DELETE" }),
      );
      expect(deleted.status).toBe(200);
      expect(await deleted.json()).toEqual({ deleted: true });
    });

    it("createAvatar/deleteAvatar enforce optimistic CAS (409 AVATAR_CHANGED) and clean up previous/new avatars", async () => {
      const form = new FormData();
      form.append("image", new Blob(["x"], { type: "image/png" }));
      multipartMock.mockResolvedValueOnce(form);
      saveImageMock.mockResolvedValueOnce("avatars/u/new.webp");

      // Race lost during CAS update: select returns old avatar_path, update returns null
      mockDb = createMockDb({
        onFrom: async (call) => {
          if (call.op === "select") {
            return { data: { avatar_path: "avatars/u/old.webp" }, error: null };
          }
          return { data: null, error: null };
        },
      });

      const conflict = await createAvatar(
        makeRequest("/api/profile/avatar", {
          method: "POST",
          headers: { "content-type": "multipart/form-data; boundary=abc" },
          body: "ignored",
        }),
      );
      expect(conflict.status).toBe(409);
      expect((await conflict.json()).error.code).toBe("AVATAR_CHANGED");
      expect(removeImageMock).toHaveBeenCalledWith("avatars/u/new.webp");

      // Success deleteAvatar removes previous avatar
      vi.clearAllMocks();
      const updatedRow = makeProfileRow({ avatar_path: null });
      mockDb = createMockDb({
        onFrom: async (call) => {
          if (call.op === "select") {
            return { data: { avatar_path: "avatars/u/old.webp" }, error: null };
          }
          return { data: updatedRow, error: null };
        },
      });
      const del = await deleteAvatar(
        makeRequest("/api/profile/avatar", { method: "DELETE" }),
      );
      expect(del.status).toBe(200);
      expect(removeImageMock).toHaveBeenCalledWith("avatars/u/old.webp");

      // avatarImage delegates to serveImage
      mockDb = createMockDb({
        onFrom: async () => ({ data: { avatar_path: "avatars/u/live.webp" }, error: null }),
      });
      await avatarImage(makeRequest(`/api/profile/avatar/${USER_ID}`), {
        params: Promise.resolve({ id: USER_ID }),
      });
      expect(serveImageMock).toHaveBeenCalledWith("avatars/u/live.webp");
    });
  });
});

import { webcrypto } from "node:crypto";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { toBase64Url } from "@/lib/moku/dm/crypto";
import {
  appendMessage,
  createInboxIdentity,
  dmCursor,
  dmRequestBody,
  dmUuid,
  findInboxMember,
  getIdentity,
  inboxThreads,
  readMessages,
  requireDmEnabled,
  startThread,
} from "@/lib/moku/dm/server";
import { DM_BACKUP_ITERATIONS, DM_VERSION } from "@/lib/moku/dm/types";
import {
  CLIENT_ID,
  createMockDb,
  KEY_ID,
  makeRequest,
  PEER_ID,
  PEER_KEY_ID,
  REQUEST_ID,
  THREAD_ID,
  USER_ID,
  withEnv,
} from "./helpers";

let mockDb = createMockDb();

vi.mock("server-only", () => ({}));
vi.mock("@/lib/moku/server/db", () => ({
  db: () => mockDb.client,
  rpc: (name: string, args: Record<string, unknown>) => mockDb.client.rpc(name, args).then(({ data }) => data),
}));

describe("dm server", () => {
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
    const rawPub = new Uint8Array(
      await webcrypto.subtle.exportKey("raw", pair.publicKey),
    );
    validPublicKey = toBase64Url(rawPub);
    validIv = toBase64Url(new Uint8Array(12).fill(7));
    validSalt = toBase64Url(new Uint8Array(16).fill(9));
    validBackupCipher = toBase64Url(new Uint8Array(120).fill(3));
    validMsgCipher = toBase64Url(new Uint8Array(32).fill(5));
  });

  beforeEach(() => {
    vi.clearAllMocks();
    mockDb = createMockDb();
  });

  it("gates Inbox with DM_ENABLED", async () => {
    await withEnv({ DM_ENABLED: "false" }, () => {
      expect(() => requireDmEnabled()).toThrowError(/unavailable/i);
    });
    await withEnv({ DM_ENABLED: "true" }, () => {
      expect(() => requireDmEnabled()).not.toThrow();
    });
  });

  it("validates dmUuid, dmCursor, and dmRequestBody", async () => {
    expect(dmUuid(REQUEST_ID)).toBe(REQUEST_ID);
    expect(() => dmUuid(REQUEST_ID.toUpperCase())).toThrow();
    expect(() => dmUuid("bad")).toThrow();

    expect(dmCursor(null)).toBeUndefined();
    expect(dmCursor("42")).toBe(42);
    expect(() => dmCursor("10000001")).toThrow();
    expect(() => dmCursor("-1")).toThrow();

    await expect(
      dmRequestBody(makeRequest("/api/dm", { json: ["array"] })),
    ).rejects.toMatchObject({ status: 400, code: "invalid_body" });
    await expect(
      dmRequestBody(makeRequest("/api/dm", { json: { action: "threads" } })),
    ).resolves.toEqual({ action: "threads" });
  });

  describe("createInboxIdentity", () => {
    it("rejects mismatched userId, non-uncompressed P-256 keys, and invalid backup lengths", async () => {
      const baseIdentity = {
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
      };

      await expect(
        createInboxIdentity(USER_ID, { ...baseIdentity, userId: PEER_ID }),
      ).rejects.toMatchObject({ status: 400, code: "invalid_identity" });

      const badPrefix = new Uint8Array(65).fill(1);
      badPrefix[0] = 2;
      await expect(
        createInboxIdentity(USER_ID, {
          ...baseIdentity,
          publicKey: toBase64Url(badPrefix),
        }),
      ).rejects.toMatchObject({ status: 400, code: "invalid_identity" });

      await expect(
        createInboxIdentity(USER_ID, {
          ...baseIdentity,
          backup: { ...baseIdentity.backup, iv: toBase64Url(new Uint8Array(8)) },
        }),
      ).rejects.toMatchObject({ status: 400, code: "invalid_envelope" });
    });

    it("handles idempotent 23505 when matching and throws 409 identity_exists when mismatched", async () => {
      const input = {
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
      };

      const storedRow = {
        user_id: USER_ID,
        key_id: KEY_ID,
        public_key: validPublicKey,
        version: DM_VERSION,
        backup_ciphertext: validBackupCipher,
        backup_iv: validIv,
        backup_salt: validSalt,
        backup_iterations: DM_BACKUP_ITERATIONS,
      };

      mockDb = createMockDb({
        onFrom: async (call) => {
          if (call.op === "insert") {
            return { data: null, error: { code: "23505" } };
          }
          return { data: storedRow, error: null };
        },
      });

      const idempotent = await createInboxIdentity(USER_ID, input);
      expect(idempotent.keyId).toBe(KEY_ID);

      mockDb = createMockDb({
        onFrom: async (call) => {
          if (call.op === "insert") {
            return { data: null, error: { code: "23505" } };
          }
          return {
            data: { ...storedRow, key_id: PEER_KEY_ID },
            error: null,
          };
        },
      });

      await expect(createInboxIdentity(USER_ID, input)).rejects.toMatchObject({
        status: 409,
        code: "identity_exists",
      });
    });

    it("reads existing identity via getIdentity", async () => {
      mockDb = createMockDb({ onFrom: async () => ({ data: null, error: null }) });
      await expect(getIdentity(USER_ID)).resolves.toBeNull();
    });
  });

  describe("findInboxMember, inboxThreads, startThread", () => {
    it("normalizes @handle lookup and rejects self/missing members", async () => {
      await expect(findInboxMember(USER_ID, "@")).rejects.toMatchObject({
        status: 400,
        code: "invalid_username",
      });

      mockDb = createMockDb({
        onFrom: async (call) => {
          if (call.table === "profiles") {
            return {
              data: { id: PEER_ID, username: "peer_one", display_name: "Peer" },
              error: null,
            };
          }
          return {
            data: { user_id: PEER_ID, key_id: PEER_KEY_ID, public_key: validPublicKey },
            error: null,
          };
        },
      });

      const member = await findInboxMember(USER_ID, " @Peer_One ");
      expect(member.username).toBe("peer_one");
      expect(member.identity?.keyId).toBe(PEER_KEY_ID);
      expect(mockDb.fromCalls[0].filters).toContainEqual({
        op: "neq",
        args: ["id", USER_ID],
      });
    });

    it("hydrates inboxThreads and maps startThread errors", async () => {
      mockDb = createMockDb({
        onFrom: async (call) => {
          if (call.table === "dm_threads") {
            return {
              data: [
                {
                  id: THREAD_ID,
                  user_a: USER_ID,
                  user_b: PEER_ID,
                  created_at: "2026-11-27T12:00:00Z",
                  last_message_at: null,
                },
              ],
              error: null,
            };
          }
          if (call.table === "profiles") {
            return {
              data: [{ id: PEER_ID, username: "peer_one", display_name: "Peer" }],
              error: null,
            };
          }
          return {
            data: [{ user_id: PEER_ID, key_id: PEER_KEY_ID, public_key: validPublicKey }],
            error: null,
          };
        },
      });

      const threads = await inboxThreads(USER_ID);
      expect(threads).toHaveLength(1);
      expect(threads[0].peer.id).toBe(PEER_ID);

      mockDb = createMockDb({
        onRpc: async () => ({ data: null, error: { code: "P0001" } }),
      });
      await expect(startThread(USER_ID, PEER_ID)).rejects.toMatchObject({
        status: 409,
        code: "identity_required",
      });

      mockDb = createMockDb({
        onRpc: async () => ({ data: null, error: { code: "22023" } }),
      });
      await expect(startThread(USER_ID, PEER_ID)).rejects.toMatchObject({
        status: 400,
        code: "invalid_member",
      });
    });
  });

  describe("readMessages and appendMessage", () => {
    it("rejects simultaneous after & before, checks membership, reverses DESC initial page, and computes hasMore", async () => {
      await expect(readMessages(USER_ID, THREAD_ID, 1, 10)).rejects.toMatchObject({
        status: 400,
        code: "invalid_cursor",
      });

      const makeMsgRow = (seq: number) => ({
        thread_id: THREAD_ID,
        seq,
        client_id: CLIENT_ID,
        sender_id: USER_ID,
        recipient_id: PEER_ID,
        sender_key_id: KEY_ID,
        recipient_key_id: PEER_KEY_ID,
        version: DM_VERSION,
        iv: validIv,
        ciphertext: validMsgCipher,
        created_at: `2026-11-27T12:00:0${seq}Z`,
      });

      // Return 51 rows (newest first: 51..1) -> initial page reverses top 50 to 2..51 and sets hasMore: true
      const rows = Array.from({ length: 51 }, (_, idx) => makeMsgRow(51 - idx));
      mockDb = createMockDb({
        onFrom: async (call) => {
          if (call.table === "dm_threads") {
            return { data: { id: THREAD_ID }, error: null };
          }
          return { data: rows, error: null };
        },
      });

      const initial = await readMessages(USER_ID, THREAD_ID);
      expect(initial.hasMore).toBe(true);
      expect(initial.messages).toHaveLength(50);
      expect(initial.messages[0].seq).toBe(2);
      expect(initial.messages[49].seq).toBe(51);

      // Forward sync with `after` preserves ascending order
      mockDb = createMockDb({
        onFrom: async (call) => {
          if (call.table === "dm_threads") {
            return { data: { id: THREAD_ID }, error: null };
          }
          return { data: [makeMsgRow(52), makeMsgRow(53)], error: null };
        },
      });
      const forward = await readMessages(USER_ID, THREAD_ID, 51);
      expect(forward.hasMore).toBe(false);
      expect(forward.messages.map((m) => m.seq)).toEqual([52, 53]);
    });

    it("validates senderId and maps moku_append_dm SQL error codes", async () => {
      const envelope = {
        version: DM_VERSION,
        senderId: USER_ID,
        threadId: THREAD_ID,
        clientId: CLIENT_ID,
        recipientId: PEER_ID,
        senderKeyId: KEY_ID,
        recipientKeyId: PEER_KEY_ID,
        iv: validIv,
        ciphertext: validMsgCipher,
      };

      await expect(
        appendMessage(USER_ID, { ...envelope, senderId: PEER_ID }),
      ).rejects.toMatchObject({ status: 400, code: "invalid_sender" });

      for (const [code, status, errCode] of [
        ["P0002", 404, "thread_missing"],
        ["P0001", 409, "identity_changed"],
        ["23505", 409, "message_conflict"],
      ] as const) {
        mockDb = createMockDb({
          onRpc: async () => ({ data: null, error: { code } }),
        });
        await expect(appendMessage(USER_ID, envelope)).rejects.toMatchObject({
          status,
          code: errCode,
        });
      }

      mockDb = createMockDb({
        onRpc: async () => ({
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
        }),
      });
      const appended = await appendMessage(USER_ID, envelope);
      expect(appended.seq).toBe(1);
      expect(appended.threadId).toBe(THREAD_ID);
    });
  });
});

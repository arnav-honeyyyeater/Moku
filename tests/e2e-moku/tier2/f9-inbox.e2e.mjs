import { randomUUID } from "node:crypto";
import { ensureInboxReady, openAndVerifyThread } from "../lib/client.mjs";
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
    id: "T2-F9-01",
    tier: 2,
    feature: 9,
    name: "Wrong recovery phrase & malformed phrase",
    async run(ctx) {
      if (!ctx.dmEnabled) skipTest("SKIPPED_DM_DISABLED", "DM_ENABLED=false");

      // Ensure A has a server identity first
      const seedCtx = await ctx.client.newJudgeContext("A");
      let realPhrase = "";
      try {
        const seedPage = await ctx.client.newPage(seedCtx);
        ({ phrase: realPhrase } = await runInboxGate(ctx, seedPage, "A"));
      } finally {
        await seedCtx.close();
      }

      const freshCtx = await ctx.client.newJudgeContext("A");
      try {
        const page = await ctx.client.newPage(freshCtx);
        await page.goto(`${ctx.baseUrl}/inbox`, { waitUntil: "networkidle" });
        await page.locator("h2#dm-gate-title", { hasText: "Unlock your Inbox" }).waitFor();

        await page.getByLabel("Recovery phrase").fill("short");
        await page.getByRole("button", { name: "Unlock Inbox" }).click();
        await page.locator("section[aria-labelledby='dm-gate-title'] [role='alert']").waitFor();

        const wrongPhrase = realPhrase.startsWith("AAAA")
          ? "BBBB-BBBB-BBBB-BBBB-BBBB-BBBB-BBBB-BBBB"
          : "AAAA-AAAA-AAAA-AAAA-AAAA-AAAA-AAAA-AAAA";
        await page.getByLabel("Recovery phrase").fill(wrongPhrase);
        await page.getByRole("button", { name: "Unlock Inbox" }).click();
        const err = page.locator("section[aria-labelledby='dm-gate-title'] [role='alert']");
        await err.waitFor();
        assertIncludes((await err.textContent()) || "", "Could not unlock your Inbox", "wrong phrase error");
        assertEqual(await page.locator("section[aria-label='Conversations']").count(), 0, "Workspace stays locked");
      } finally {
        await freshCtx.close();
      }
    },
  },
  {
    id: "T2-F9-02",
    tier: 2,
    feature: 9,
    name: "Ciphertext & AAD tampering rejection",
    async run(ctx) {
      if (!ctx.dmEnabled) skipTest("SKIPPED_DM_DISABLED", "DM_ENABLED=false");

      const judgeB = await ctx.client.ensureJudge("B");
      const ctxA = await ctx.client.newJudgeContext("A");
      const ctxB = await ctx.client.newJudgeContext("B");
      const msgText = `Tamper baseline [e2e:${ctx.runId}]`;

      try {
        const pageA = await ctx.client.newPage(ctxA);
        const pageB = await ctx.client.newPage(ctxB);
        await runInboxGate(ctx, pageA, "A");
        await runInboxGate(ctx, pageB, "B");

        const { convo } = await openAndVerifyThread(pageA, judgeB.profile.username);
        await convo.locator("#encrypted-message").fill(msgText);
        await convo.getByRole("button", { name: "Send" }).click();
        await convo.locator("ol[aria-label='Messages'] li", { hasText: msgText }).waitFor({ timeout: 10_000 });

        // Tamper ciphertext in GET /api/dm?resource=messages
        await pageA.route("**/api/dm?resource=messages*", async (route) => {
          const response = await route.fetch();
          const json = await response.json();
          if (Array.isArray(json.messages) && json.messages.length > 0) {
            const last = json.messages[json.messages.length - 1];
            const firstChar = last.ciphertext[0] === "A" ? "B" : "A";
            last.ciphertext = firstChar + last.ciphertext.slice(1);
          }
          await route.fulfill({ response, json });
        });

        await pageA.reload({ waitUntil: "domcontentloaded" });
        const { convo: tamperedConvo } = await openAndVerifyThread(pageA, judgeB.profile.username);
        await tamperedConvo.locator("ol[aria-label='Messages'] li", {
          hasText: "This message could not be decrypted.",
        }).first().waitFor({ timeout: 10_000 });

        // Tamper AAD (clientId)
        await pageA.unroute("**/api/dm?resource=messages*");
        await pageA.route("**/api/dm?resource=messages*", async (route) => {
          const response = await route.fetch();
          const json = await response.json();
          if (Array.isArray(json.messages) && json.messages.length > 0) {
            json.messages[json.messages.length - 1].clientId = randomUUID();
          }
          await route.fulfill({ response, json });
        });

        await pageA.reload({ waitUntil: "domcontentloaded" });
        const { convo: aadConvo } = await openAndVerifyThread(pageA, judgeB.profile.username);
        await aadConvo.locator("ol[aria-label='Messages'] li", {
          hasText: "This message could not be decrypted.",
        }).first().waitFor({ timeout: 10_000 });
      } finally {
        await ctxA.close();
        await ctxB.close();
      }
    },
  },
  {
    id: "T2-F9-03",
    tier: 2,
    feature: 9,
    name: "Server envelope & outsider/key-mismatch rejection",
    async run(ctx) {
      if (!ctx.dmEnabled) skipTest("SKIPPED_DM_DISABLED", "DM_ENABLED=false");

      const judgeA = await ctx.client.ensureJudge("A");
      const judgeB = await ctx.client.ensureJudge("B");

      const ctxA = await ctx.client.newJudgeContext("A");
      const ctxB = await ctx.client.newJudgeContext("B");
      try {
        const pageA = await ctx.client.newPage(ctxA);
        const pageB = await ctx.client.newPage(ctxB);
        await runInboxGate(ctx, pageA, "A");
        await runInboxGate(ctx, pageB, "B");
        const { convo } = await openAndVerifyThread(pageA, judgeB.profile.username);
        const seedMsg = `Conflict baseline [e2e:${ctx.runId}]`;
        await convo.locator("#encrypted-message").fill(seedMsg);
        await convo.getByRole("button", { name: "Send" }).click();
        await convo.locator("ol[aria-label='Messages'] li", { hasText: seedMsg }).waitFor({ timeout: 10_000 });
      } finally {
        await ctxA.close();
        await ctxB.close();
      }

      const idARes = await ctx.client.apiAs("A", "/api/dm?resource=identity");
      const idBRes = await ctx.client.apiAs("A", `/api/dm?resource=member&username=${encodeURIComponent(judgeB.profile.username)}`);
      const threadsRes = await ctx.client.apiAs("A", "/api/dm?resource=threads");
      assertEqual(threadsRes.status, 200, "Thread list loaded");
      const threadAB = threadsRes.data.threads.find((t) => t.peer.id === judgeB.userId);
      assert(threadAB, "Thread A-B exists");

      // Outsider C denied
      const outsiderRead = await ctx.client.apiAs("C", `/api/dm?resource=messages&threadId=${threadAB.id}`);
      assertEqual(outsiderRead.status, 404, "Outsider C reading A-B messages returns 404");
      assertEqual(outsiderRead.data?.error?.code, "thread_missing", "thread_missing");

      const validIv = "AAAAAAAAAAAAAAAA"; // 12 bytes base64url (16 chars)
      const validCt = "A".repeat(32);

      // Mismatched recipientKeyId -> 409 identity_changed
      const badKeyRes = await ctx.client.apiAs("A", "/api/dm", {
        method: "POST",
        jsonBody: {
          action: "send",
          envelope: {
            version: 1,
            threadId: threadAB.id,
            clientId: randomUUID(),
            senderId: judgeA.userId,
            recipientId: judgeB.userId,
            senderKeyId: idARes.data.identity.keyId,
            recipientKeyId: randomUUID(),
            iv: validIv,
            ciphertext: validCt,
          },
        },
      });
      assertEqual(badKeyRes.status, 409, "Mismatched recipientKeyId returns 409");
      assertEqual(badKeyRes.data?.error?.code, "identity_changed", "identity_changed");

      // > 8KB ciphertext -> 400 invalid_envelope
      const hugeCtRes = await ctx.client.apiAs("A", "/api/dm", {
        method: "POST",
        jsonBody: {
          action: "send",
          envelope: {
            version: 1,
            threadId: threadAB.id,
            clientId: randomUUID(),
            senderId: judgeA.userId,
            recipientId: judgeB.userId,
            senderKeyId: idARes.data.identity.keyId,
            recipientKeyId: idBRes.data.member.identity.keyId,
            iv: validIv,
            ciphertext: "A".repeat(11_000),
          },
        },
      });
      assertEqual(hugeCtRes.status, 400, ">8KB ciphertext rejected 400");
      assertEqual(hugeCtRes.data?.error?.code, "invalid_envelope", "invalid_envelope");

      // Conflicting clientId -> 409 message_conflict
      const msgList = await ctx.client.apiAs("A", `/api/dm?resource=messages&threadId=${threadAB.id}`);
      assertEqual(msgList.status, 200, "Message history loaded");
      const existingFromA = msgList.data.messages.find((m) => m.senderId === judgeA.userId);
      assert(existingFromA, "Message from Judge A exists in thread A-B");
      const conflictRes = await ctx.client.apiAs("A", "/api/dm", {
        method: "POST",
        jsonBody: {
          action: "send",
          envelope: {
            version: 1,
            threadId: threadAB.id,
            clientId: existingFromA.clientId,
            senderId: judgeA.userId,
            recipientId: judgeB.userId,
            senderKeyId: idARes.data.identity.keyId,
            recipientKeyId: idBRes.data.member.identity.keyId,
            iv: "BBBBBBBBBBBBBBBB",
            ciphertext: "B".repeat(32),
          },
        },
      });
      assertEqual(conflictRes.status, 409, "Conflicting clientId returns 409");
      assertEqual(conflictRes.data?.error?.code, "message_conflict", "message_conflict");
    },
  },
  {
    id: "T2-F9-04",
    tier: 2,
    feature: 9,
    name: "Peer safety-code / key change warning",
    async run(ctx) {
      if (!ctx.dmEnabled) skipTest("SKIPPED_DM_DISABLED", "DM_ENABLED=false");

      const judgeA = await ctx.client.ensureJudge("A");
      const judgeB = await ctx.client.ensureJudge("B");

      const ctxA = await ctx.client.newJudgeContext("A");
      const ctxB = await ctx.client.newJudgeContext("B");
      try {
        const pageA = await ctx.client.newPage(ctxA);
        const pageB = await ctx.client.newPage(ctxB);
        await runInboxGate(ctx, pageA, "A");
        await runInboxGate(ctx, pageB, "B");

        await openAndVerifyThread(pageA, judgeB.profile.username);

        // Mutate pinned safety code in A's IndexedDB to simulate peer key change
        await pageA.evaluate(async ({ accountId, peerId }) => {
          const db = await new Promise((resolve, reject) => {
            const req = indexedDB.open("moku-inbox", 1);
            req.onsuccess = () => resolve(req.result);
            req.onerror = () => reject(req.error);
          });
          try {
            await new Promise((resolve, reject) => {
              const tx = db.transaction("device", "readwrite");
              tx.objectStore("device").put("0000 0000 0000 0000 0000 0000 0000 0000", `pin:${accountId}:${peerId}`);
              tx.oncomplete = () => resolve();
              tx.onerror = () => reject(tx.error);
            });
          } finally {
            db.close();
          }
        }, { accountId: judgeA.userId, peerId: judgeB.userId });

        await pageA.reload({ waitUntil: "domcontentloaded" });
        await pageA.locator("#inbox-member").fill(judgeB.profile.username);
        await pageA.getByRole("button", { name: "Find member" }).click();
        await pageA.getByRole("button", { name: "Open", exact: true }).click();

        const convo = pageA.locator("section[aria-label^='Conversation with ']");
        await convo.locator("h3", { hasText: "Safety code changed" }).waitFor({ timeout: 10_000 });
        assertEqual(await convo.locator("#encrypted-message").count(), 0, "Composer locked until re-verified");

        await convo.getByRole("button", { name: "The codes match" }).click();
        await convo.locator("#encrypted-message").waitFor({ timeout: 10_000 });
      } finally {
        await ctxA.close();
        await ctxB.close();
      }
    },
  },
  {
    id: "T2-F9-05",
    tier: 2,
    feature: 9,
    name: "Offline outbox queue, retry & reconnect catch-up",
    async run(ctx) {
      if (!ctx.dmEnabled) skipTest("SKIPPED_DM_DISABLED", "DM_ENABLED=false");

      const judgeA = await ctx.client.ensureJudge("A");
      const judgeB = await ctx.client.ensureJudge("B");
      const ctxA = await ctx.client.newJudgeContext("A");
      const ctxB = await ctx.client.newJudgeContext("B");
      const retryMsg = `Outbox retry [e2e:${ctx.runId}]`;

      try {
        const pageA = await ctx.client.newPage(ctxA);
        const pageB = await ctx.client.newPage(ctxB);
        await runInboxGate(ctx, pageA, "A");
        await runInboxGate(ctx, pageB, "B");

        const { convo: convoA } = await openAndVerifyThread(pageA, judgeB.profile.username);
        const { convo: convoB } = await openAndVerifyThread(pageB, judgeA.profile.username);

        // Abort the send POST once to force outbox retention
        let aborted = false;
        await pageA.route("**/api/dm", async (route) => {
          const req = route.request();
          if (!aborted && req.method() === "POST" && (req.postData() || "").includes("\"send\"")) {
            aborted = true;
            await route.abort("failed");
            return;
          }
          await route.continue();
        });

        await convoA.locator("#encrypted-message").fill(retryMsg);
        await convoA.getByRole("button", { name: "Send" }).click();

        const outbox = convoA.locator("ul[aria-label='Messages waiting to send']");
        await outbox.waitFor({ timeout: 10_000 });

        await pageA.unroute("**/api/dm");
        await outbox.getByRole("button", { name: "Retry" }).click();

        await outbox.waitFor({ state: "detached", timeout: 10_000 });
        await convoA.locator("ol[aria-label='Messages'] li", { hasText: retryMsg }).waitFor({ timeout: 10_000 });
        await convoB.locator("ol[aria-label='Messages'] li", { hasText: retryMsg }).waitFor({ timeout: 15_000 });
      } finally {
        await ctxA.close();
        await ctxB.close();
      }
    },
  },
];

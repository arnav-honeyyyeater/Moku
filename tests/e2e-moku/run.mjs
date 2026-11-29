import { randomBytes } from "node:crypto";
import {
  assertMonitorClean,
  createMonitorState,
  SkipTestError,
} from "./lib/assertions.mjs";
import { CleanupRegistry } from "./lib/cleanup.mjs";
import {
  detectAuthCapabilities,
  detectDmEnabled,
  launchBrowser,
  MokuTestClient,
} from "./lib/client.mjs";
import {
  createTempStateDir,
  loadSuiteEnv,
  parseCliArgs,
  REPO_ROOT,
  resolveBaseUrl,
} from "./lib/config.mjs";
import { DbTimeHelper } from "./lib/db-helper.mjs";

import { tests as t1f1 } from "./tier1/f1-auth.e2e.mjs";
import { tests as t1f2 } from "./tier1/f2-profiles.e2e.mjs";
import { tests as t1f3 } from "./tier1/f3-feed.e2e.mjs";
import { tests as t1f4 } from "./tier1/f4-study-card.e2e.mjs";
import { tests as t1f5 } from "./tier1/f5-focus.e2e.mjs";
import { tests as t1f6 } from "./tier1/f6-notes.e2e.mjs";
import { tests as t1f7 } from "./tier1/f7-discover.e2e.mjs";
import { tests as t1f8 } from "./tier1/f8-security.e2e.mjs";
import { tests as t1f9 } from "./tier1/f9-inbox.e2e.mjs";

import { tests as t2f1 } from "./tier2/f1-auth.e2e.mjs";
import { tests as t2f2 } from "./tier2/f2-profiles.e2e.mjs";
import { tests as t2f3 } from "./tier2/f3-feed.e2e.mjs";
import { tests as t2f4 } from "./tier2/f4-study-card.e2e.mjs";
import { tests as t2f5 } from "./tier2/f5-focus.e2e.mjs";
import { tests as t2f6 } from "./tier2/f6-notes.e2e.mjs";
import { tests as t2f7 } from "./tier2/f7-discover.e2e.mjs";
import { tests as t2f8 } from "./tier2/f8-security.e2e.mjs";
import { tests as t2f9 } from "./tier2/f9-inbox.e2e.mjs";

import { tests as t3 } from "./tier3/pairwise.e2e.mjs";
import { tests as t4 } from "./tier4/scenarios.e2e.mjs";

const ALL_TESTS = [
  ...t1f1, ...t1f2, ...t1f3, ...t1f4, ...t1f5, ...t1f6, ...t1f7, ...t1f8, ...t1f9,
  ...t2f1, ...t2f2, ...t2f3, ...t2f4, ...t2f5, ...t2f6, ...t2f7, ...t2f8, ...t2f9,
  ...t3,
  ...t4,
];

function printUsage() {
  console.log(`Usage: node tests/e2e-moku/run.mjs [options]

Modes:
  --dry-run, --list            Validate manifest & print catalog (default; 0 network/browser calls)
  --live                       Execute E2E tests against a running Moku server

Options:
  --base-url <url>             Target origin (default: APP_ORIGIN or http://localhost:3000)
  --tier <1|2|3|4|all>         Filter by tier (default: all)
  --feature <1..9>             Filter by feature number (1-9)
  --dm-mode <auto|enabled|disabled>  DM_ENABLED handling (default: auto)
  --allow-db-time-helper       Enable service-role DB helper for deadline/expiry/IST tests
  --include-rate-limit-stress  Enable opt-in 429 burst tests (T2-F8-05, T2-F8-06)
  --headed                     Launch visible browser window
  --help, -h                   Show this help`);
}

function validateRegistry(allTests) {
  const seen = new Set();
  const counts = { 1: 0, 2: 0, 3: 0, 4: 0 };

  for (const test of allTests) {
    if (!test.id || seen.has(test.id)) {
      throw new Error(`Duplicate or missing test ID: ${test.id}`);
    }
    seen.add(test.id);
    if (![1, 2, 3, 4].includes(test.tier)) {
      throw new Error(`Invalid tier ${test.tier} on ${test.id}`);
    }
    counts[test.tier] += 1;
  }

  if (counts[1] < 45) throw new Error(`Tier 1 count (${counts[1]}) below minimum threshold 45`);
  if (counts[2] < 45) throw new Error(`Tier 2 count (${counts[2]}) below minimum threshold 45`);
  if (counts[3] < 9) throw new Error(`Tier 3 count (${counts[3]}) below minimum threshold 9`);
  if (counts[4] < 5) throw new Error(`Tier 4 count (${counts[4]}) below minimum threshold 5`);

  return counts;
}

function filterTests(allTests, options) {
  return allTests.filter((test) => {
    if (options.tier !== "all" && String(test.tier) !== options.tier) return false;
    if (options.feature !== null && test.feature !== options.feature) return false;
    return true;
  });
}

async function runLive(selected, options, counts) {
  loadSuiteEnv(REPO_ROOT);
  const baseUrl = resolveBaseUrl(options.baseUrl);
  const runId = randomBytes(3).toString("hex");
  const tempState = createTempStateDir(runId);
  const monitor = createMonitorState();
  const dbHelper = new DbTimeHelper({ enabled: options.allowDbTimeHelper });
  const runCleanup = new CleanupRegistry();

  let browser;
  let client;
  const results = [];
  let cleanupErrors = [];
  let monitorFailure = null;

  try {
    browser = await launchBrowser({ headed: options.headed });
    client = new MokuTestClient({ browser, baseUrl, tempDir: tempState.dir, monitor });

    for (const key of ["A", "B", "C"]) {
      if (!client.hasJudgeCredentials(key)) {
        throw new Error(`Missing JUDGE_${key}_EMAIL or JUDGE_${key}_PASSWORD in env/.env.judges.local`);
      }
      await client.ensureJudge(key);
    }

    const dmEnabled = await detectDmEnabled(client, options.dmMode);
    if (dmEnabled && selected.some(({ feature, tier }) => feature === 9 || tier === 4)
      && dbHelper.isAvailable() && new URL(dbHelper.supabaseUrl).hostname === "uowunmtedxbjqlxnjxkm.supabase.co") {
      const first = await client.ensureJudge("A");
      const second = await client.ensureJudge("B");
      for (const [judge, own, other] of [["A", first, second], ["B", second, first]]) {
        const follows = await dbHelper.rest(`follows?follower_id=eq.${own.userId}&followed_id=eq.${other.userId}&select=follower_id`);
        if (follows.length) continue;
        const path = `/api/connections/${other.userId}`;
        const added = await client.apiAs(judge, path, { method: "PATCH", jsonBody: { action: "follow", value: true } });
        if (added.status !== 200) throw new Error("Could not connect the isolated Messages fixtures.");
        runCleanup.register("restore fixture follows", async () => {
          const removed = await client.apiAs(judge, path, { method: "PATCH", jsonBody: { action: "follow", value: false } });
          if (removed.status !== 200) throw new Error(`Could not restore fixture follows (${removed.status}).`);
        });
      }
      const [userA, userB] = [first.userId, second.userId].sort();
      const [thread] = await dbHelper.rest(`dm_threads?user_a=eq.${userA}&user_b=eq.${userB}&select=id,requested_by,request_status`);
      if (thread?.request_status === "pending") {
        const recipient = thread.requested_by === first.userId ? "B" : "A";
        const accepted = await client.apiAs(recipient, "/api/dm", { method: "POST",
          jsonBody: { action: "conversation", threadId: thread.id, kind: "respond", value: true } });
        if (accepted.status !== 200) throw new Error("Could not accept the pending request between the isolated fixtures.");
        runCleanup.register("restore the fixture's pending request", () => dbHelper.rest(`dm_threads?id=eq.${thread.id}`, {
          method: "PATCH", jsonBody: { request_status: "pending" },
        }));
      }
    }
    const { signupsOpen, turnstileEnabled } = await detectAuthCapabilities(baseUrl);
    const preExistingDmIdentities = new Set();
    if (dbHelper.isAvailable()) {
      for (const key of ["A", "B", "C"]) {
        const j = await client.ensureJudge(key);
        const row = await dbHelper.getDmIdentityRow(j.userId);
        if (row) preExistingDmIdentities.add(key);
      }
    }

    const ctx = {
      runId,
      baseUrl,
      options,
      client,
      dbHelper,
      dmEnabled,
      signupsOpen,
      turnstileEnabled,
      monitor,
      runCleanup,
      preExistingDmIdentities,
      sessionPhrases: new Map(),
    };

    console.log(
      `Moku E2E Live Run [${runId}] -> ${baseUrl} | dmEnabled=${dmEnabled} | signupsOpen=${signupsOpen} | turnstile=${turnstileEnabled} | dbTimeHelper=${dbHelper.isAvailable()} | selected=${selected.length}/${ALL_TESTS.length} (T1:${counts[1]}, T2:${counts[2]}, T3:${counts[3]}, T4:${counts[4]})`,
    );

    const ordered = [
      ...selected.filter((t) => !t.stress),
      ...selected.filter((t) => t.stress),
    ];

    for (const test of ordered) {
      const started = Date.now();
      try {
        await test.run(ctx);
        const ms = Date.now() - started;
        results.push({ id: test.id, status: "PASS", ms });
        console.log(`PASS    ${test.id} (${ms}ms) - ${test.name}`);
      } catch (error) {
        const ms = Date.now() - started;
        if (error instanceof SkipTestError) {
          results.push({ id: test.id, status: `SKIPPED:${error.reason}`, ms, detail: error.details });
          console.log(`SKIP    ${test.id} [${error.reason}] - ${test.name}`);
        } else {
          const msg = error instanceof Error ? error.message : String(error);
          results.push({ id: test.id, status: "FAIL", ms, detail: msg });
          console.error(`FAIL    ${test.id} (${ms}ms) - ${test.name}\n        ${msg}`);
        }
      }
    }

    try {
      assertMonitorClean(monitor);
    } catch (error) {
      monitorFailure = error instanceof Error ? error.message : String(error);
    }
  } finally {
    if (client) {
      await client.closeAllContexts();
    }
    cleanupErrors = await runCleanup.runAll();
    if (browser) {
      await browser.close().catch(() => {});
    }
    tempState.cleanup();
  }

  const passed = results.filter((r) => r.status === "PASS").length;
  const failed = results.filter((r) => r.status === "FAIL").length;
  const skipped = results.filter((r) => r.status.startsWith("SKIPPED:")).length;

  console.log("\n=== Moku E2E Summary ===");
  console.log(`Total: ${results.length} | PASS: ${passed} | FAIL: ${failed} | SKIPPED: ${skipped}`);
  console.log(`PageErrors: ${monitor.pageErrors.length} | Unexpected 5xx: ${monitor.unexpected5xx.length} | CleanupErrors: ${cleanupErrors.length}`);

  if (monitorFailure) console.error(`Monitor failure: ${monitorFailure}`);
  for (const err of cleanupErrors) console.error(`Cleanup error: ${err}`);

  return failed === 0 && !monitorFailure && cleanupErrors.length === 0 ? 0 : 1;
}

async function main() {
  const options = parseCliArgs(process.argv.slice(2));
  if (options.help) {
    printUsage();
    process.exitCode = 0;
    return;
  }

  const counts = validateRegistry(ALL_TESTS);
  const selected = filterTests(ALL_TESTS, options);

  if (options.dryRun) {
    console.log(
      `Moku E2E Dry-Run: ${ALL_TESTS.length} unique tests validated (T1=${counts[1]}, T2=${counts[2]}, T3=${counts[3]}, T4=${counts[4]}), ${selected.length} selected.`,
    );
    for (const test of selected) {
      console.log(`  [T${test.tier} F${test.feature}] ${test.id}: ${test.name}`);
    }
    process.exitCode = 0;
    return;
  }

  if (selected.length === 0) {
    console.error("No E2E tests matched the selected filters.");
    process.exitCode = 1;
    return;
  }

  process.exitCode = await runLive(selected, options, counts);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});

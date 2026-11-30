import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { deflateSync } from "node:zlib";
import { attachPageMonitors, createMonitorState } from "./assertions.mjs";
import { getJudgesConfig, REPO_ROOT, resolvePlaywright } from "./config.mjs";

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) {
    c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const typeBuf = Buffer.from(type, "ascii");
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

export function buildValidPng(width = 16, height = 16, rgba = [52, 102, 74, 255]) {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = 1 + width * 4;
  const raw = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y += 1) {
    const rowStart = y * stride;
    raw[rowStart] = 0;
    for (let x = 0; x < width; x += 1) {
      const px = rowStart + 1 + x * 4;
      raw[px] = rgba[0];
      raw[px + 1] = rgba[1];
      raw[px + 2] = rgba[2];
      raw[px + 3] = rgba[3];
    }
  }
  const idat = deflateSync(raw);
  return Buffer.concat([
    signature,
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", idat),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

// Minimal valid 16x16 JPEG
export function buildValidJpeg() {
  return Buffer.from(
    "/9j/2wBDAAYEBQYFBAYGBQYHBwYIChAKCgkJChQODwwQFxQYGBcUFhYaHSUfGhsjHBYWICwgIyYnKSopGR8tMC0oMCUoKSj/2wBDAQcHBwoIChMKChMoGhYaKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCj/wAARCAAQABADASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAb/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFQEBAQAAAAAAAAAAAAAAAAAAAwX/xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oADAMBAAIRAxEAPwCEAAiv/9k=",
    "base64",
  );
}

// Minimal valid 1x1 lossless WebP (VP8L)
export function buildValidWebp() {
  return Buffer.from(
    "UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA=",
    "base64",
  );
}

export function loadRepoWebpFixture() {
  const p = path.join(REPO_ROOT, "public", "moku-study.webp");
  if (existsSync(p)) return readFileSync(p);
  return buildValidWebp();
}

export function buildAnimatedGif() {
  // Valid 2-frame GIF89a (1x1, 2 graphic control extension + image descriptor blocks)
  return Buffer.concat([
    Buffer.from("GIF89a", "ascii"),
    Buffer.from([
      0x01, 0x00, 0x01, 0x00, 0x80, 0x00, 0x00,
      0x00, 0x00, 0x00, 0xff, 0xff, 0xff,
      // Netscape 2.0 loop extension
      0x21, 0xff, 0x0b,
      0x4e, 0x45, 0x54, 0x53, 0x43, 0x41, 0x50, 0x45, 0x32, 0x2e, 0x30,
      0x03, 0x01, 0x00, 0x00, 0x00,
      // Frame 1
      0x21, 0xf9, 0x04, 0x00, 0x05, 0x00, 0x00, 0x00,
      0x2c, 0x00, 0x00, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00,
      0x02, 0x02, 0x44, 0x01, 0x00,
      // Frame 2
      0x21, 0xf9, 0x04, 0x00, 0x05, 0x00, 0x00, 0x00,
      0x2c, 0x00, 0x00, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00,
      0x02, 0x02, 0x4c, 0x01, 0x00,
      // Trailer
      0x3b,
    ]),
  ]);
}

export function buildCorruptedImage() {
  return Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0xff, 0x00]);
}

export function buildFakePngText() {
  return Buffer.from("Not an image - plain text disguised as PNG", "utf8");
}

export function buildOversizedImage(bytes = 3_000_001) {
  const head = buildValidJpeg();
  const out = Buffer.alloc(bytes, 0);
  head.copy(out, 0);
  return out;
}

export async function launchBrowser({ headed = false } = {}) {
  const { chromium } = resolvePlaywright();
  try {
    return await chromium.launch({ channel: "chrome", headless: !headed });
  } catch {
    return await chromium.launch({ headless: !headed });
  }
}

export async function rawHttp(baseUrl, pathOrUrl, {
  method = "GET",
  headers = {},
  body,
  cookies = [],
  redirect = "manual",
} = {}) {
  const target = new URL(pathOrUrl, baseUrl);
  const reqHeaders = new Headers(headers);
  if (cookies.length > 0 && !reqHeaders.has("cookie")) {
    reqHeaders.set("cookie", cookies.map((c) => `${c.name}=${c.value}`).join("; "));
  }
  const response = await fetch(target, {
    method,
    headers: reqHeaders,
    body,
    redirect,
  });
  const contentType = response.headers.get("content-type") || "";
  const buf = Buffer.from(await response.arrayBuffer());
  let data = null;
  const text = buf.toString("utf8");
  if (contentType.includes("application/json")) {
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }
  }
  return {
    status: response.status,
    headers: response.headers,
    contentType,
    buffer: buf,
    text,
    data,
  };
}

export class MokuTestClient {
  constructor({ browser, baseUrl, tempDir, monitor = createMonitorState() }) {
    this.browser = browser;
    this.baseUrl = new URL(baseUrl).origin;
    this.tempDir = tempDir;
    this.monitor = monitor;
    this.judgesConfig = getJudgesConfig();
    this.cache = new Map();
    this.openContexts = new Set();
  }

  hasJudgeCredentials(judgeKey) {
    const cfg = this.judgesConfig[judgeKey];
    return Boolean(cfg && cfg.email && cfg.password);
  }

  getJudgeConfig(judgeKey) {
    const cfg = this.judgesConfig[judgeKey];
    if (!cfg || !cfg.email || !cfg.password) {
      throw new Error(`Missing JUDGE_${judgeKey}_EMAIL / JUDGE_${judgeKey}_PASSWORD in environment`);
    }
    return cfg;
  }

  async newAnonContext(extraOptions = {}) {
    const context = await this.browser.newContext({
      viewport: { width: 1280, height: 800 },
      ...extraOptions,
    });
    this.openContexts.add(context);
    context.on("page", (page) => attachPageMonitors(page, this.baseUrl, this.monitor));
    return context;
  }

  async newPage(context) {
    const page = await context.newPage();
    return page;
  }

  async ensureJudge(judgeKey) {
    if (this.cache.has(judgeKey)) return this.cache.get(judgeKey);

    const cfg = this.getJudgeConfig(judgeKey);
    const context = await this.newAnonContext();
    try {
      const loginRes = await context.request.post(`${this.baseUrl}/api/auth/login`, {
        headers: {
          origin: this.baseUrl,
          "content-type": "application/json",
        },
        data: { email: cfg.email, password: cfg.password },
      });
      if (loginRes.status() !== 200) {
        const bodyText = await loginRes.text();
        let parsed = null;
        try {
          parsed = JSON.parse(bodyText);
        } catch {
          parsed = null;
        }
        if (loginRes.status() === 400 && parsed?.error?.code === "CAPTCHA_REQUIRED") {
          throw new Error(
            `Judge ${judgeKey} login failed (400 CAPTCHA_REQUIRED): Turnstile is enabled on ${this.baseUrl}. Headless /api/auth/login requires Turnstile disabled or configured with a test-bypass key.`,
          );
        }
        throw new Error(`Judge ${judgeKey} login failed (${loginRes.status()}): ${bodyText}`);
      }
      const loginJson = await loginRes.json();
      const profileRes = await context.request.get(`${this.baseUrl}/api/profile`);
      const profileJson = profileRes.status() === 200 ? await profileRes.json() : { profile: null };
      const storageStatePath = path.join(this.tempDir, `judge-${judgeKey}.json`);
      await context.storageState({ path: storageStatePath });
      const cookies = await context.cookies(this.baseUrl);

      const entry = {
        key: judgeKey,
        email: cfg.email,
        dmPhrase: cfg.dmPhrase,
        userId: loginJson.user?.id || profileJson.profile?.id || "",
        profile: profileJson.profile ?? null,
        storageStatePath,
        cookies,
      };
      this.cache.set(judgeKey, entry);
      return entry;
    } finally {
      await context.close();
      this.openContexts.delete(context);
    }
  }

  async refreshJudgeProfile(judgeKey) {
    const entry = await this.ensureJudge(judgeKey);
    const res = await this.apiAs(judgeKey, "/api/profile");
    if (res.status === 200) {
      entry.profile = res.data?.profile ?? null;
    }
    return entry.profile;
  }

  async newJudgeContext(judgeKey, extraOptions = {}) {
    const entry = await this.ensureJudge(judgeKey);
    const context = await this.browser.newContext({
      storageState: entry.storageStatePath,
      viewport: { width: 1280, height: 800 },
      ...extraOptions,
    });
    this.openContexts.add(context);
    context.on("page", (page) => attachPageMonitors(page, this.baseUrl, this.monitor));
    return context;
  }

  async getJudgeCookies(judgeKey) {
    const entry = await this.ensureJudge(judgeKey);
    return entry.cookies;
  }

  async apiAs(judgeKey, pathOrUrl, {
    method = "GET",
    jsonBody,
    multipart,
    headers = {},
    includeOrigin = true,
  } = {}) {
    const cookies = await this.getJudgeCookies(judgeKey);
    const reqHeaders = { ...headers };
    if (includeOrigin && method !== "GET" && method !== "HEAD" && !reqHeaders.origin && !reqHeaders.Origin) {
      reqHeaders.origin = this.baseUrl;
    }
    let body;
    if (jsonBody !== undefined) {
      if (!reqHeaders["content-type"] && !reqHeaders["Content-Type"]) {
        reqHeaders["content-type"] = "application/json";
      }
      body = typeof jsonBody === "string" ? jsonBody : JSON.stringify(jsonBody);
    } else if (multipart !== undefined) {
      body = multipart;
    }
    return rawHttp(this.baseUrl, pathOrUrl, { method, headers: reqHeaders, body, cookies });
  }

  async apiContext(context, pathOrUrl, {
    method = "GET",
    jsonBody,
    multipart,
    headers = {},
    includeOrigin = true,
  } = {}) {
    const cookies = await context.cookies(this.baseUrl);
    const reqHeaders = { ...headers };
    if (includeOrigin && method !== "GET" && method !== "HEAD" && !reqHeaders.origin && !reqHeaders.Origin) {
      reqHeaders.origin = this.baseUrl;
    }
    let body;
    if (jsonBody !== undefined) {
      if (!reqHeaders["content-type"] && !reqHeaders["Content-Type"]) {
        reqHeaders["content-type"] = "application/json";
      }
      body = typeof jsonBody === "string" ? jsonBody : JSON.stringify(jsonBody);
    } else if (multipart !== undefined) {
      body = multipart;
    }
    return rawHttp(this.baseUrl, pathOrUrl, { method, headers: reqHeaders, body, cookies });
  }

  async closeAllContexts() {
    for (const ctx of Array.from(this.openContexts)) {
      await ctx.close().catch(() => {});
      this.openContexts.delete(ctx);
    }
  }
}

export function buildImageFormData({ text, files = [], fieldName = "image" }) {
  const form = new FormData();
  if (text !== undefined) form.append("text", text);
  for (const file of files) {
    const blob = new Blob([file.buffer], { type: file.mimeType });
    form.append(fieldName, blob, file.filename);
  }
  return form;
}

export async function detectDmEnabled(client, dmMode) {
  if (dmMode === "enabled") return true;
  if (dmMode === "disabled") return false;
  const res = await client.apiAs("A", "/api/dm?resource=identity");
  return res.status !== 404;
}

export async function detectAuthCapabilities(baseUrl) {
  const [signupRes, loginRes] = await Promise.all([
    rawHttp(baseUrl, "/auth/signup"),
    rawHttp(baseUrl, "/auth/login"),
  ]);
  const signupsOpen = signupRes.status === 200
    ? !/Sign-ups are closed\./.test(signupRes.text)
    : process.env.SIGNUPS_ENABLED === "true";
  const turnstileEnabled = loginRes.status === 200
    ? /class="[^"]*\bmoku-captcha\b/.test(loginRes.text)
    : Boolean(process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY);
  return { signupsOpen, turnstileEnabled };
}

export async function ensureInboxReady(ctx, page, judgeKey, { allowSkipIfNoPhrase = true } = {}) {
  const judge = await ctx.client.ensureJudge(judgeKey);
  await page.goto(`${ctx.baseUrl}/inbox`, { waitUntil: "domcontentloaded" });

  const messagesHeading = page.locator("section[aria-label='Conversations'] h2", { hasText: "Messages" });
  const gateHeading = page.locator("h2#dm-gate-title");

  await Promise.race([
    messagesHeading.waitFor({ timeout: 15_000 }),
    gateHeading.waitFor({ timeout: 15_000 }),
  ]);

  if (await messagesHeading.isVisible()) {
    return { phrase: ctx.sessionPhrases.get(judgeKey) || ctx.client.getJudgeConfig(judgeKey).dmPhrase || "" };
  }

  const gateText = ((await gateHeading.textContent()) || "").trim();
  if (gateText.includes("Set up encrypted messages")) {
    if (judgeKey !== "C" && !ctx.dbHelper.isAvailable()) {
      const err = new Error(`SKIP_REQUIRED:JUDGE_${judgeKey} has no dm_identities and --allow-db-time-helper is off`);
      err.skipReason = "SKIPPED_REQUIRES_TIME_HELPER";
      throw err;
    }
    await page.getByRole("button", { name: "Create recovery phrase" }).click();
    const phrase = ((await page.locator("section[aria-labelledby='dm-gate-title'] output").textContent()) || "").trim();
    await page.getByLabel("I have saved my recovery phrase").check();
    await page.getByRole("button", { name: "Enable Inbox" }).click();
    await messagesHeading.waitFor({ timeout: 20_000 });
    ctx.sessionPhrases.set(judgeKey, phrase);

    if (ctx.dbHelper.isAvailable() && !ctx.preExistingDmIdentities.has(judgeKey)) {
      ctx.runCleanup.register(`cleanup test dm_identity for ${judgeKey}`, async () => {
        await ctx.dbHelper.deleteDmIdentityRow(judge.userId);
      });
    }
    return { phrase };
  }

  const phrase = ctx.sessionPhrases.get(judgeKey) || ctx.client.getJudgeConfig(judgeKey).dmPhrase;
  if (!phrase) {
    if (allowSkipIfNoPhrase) {
      const err = new Error(`SKIP_REQUIRED:Missing JUDGE_${judgeKey}_DM_PHRASE for existing dm_identity`);
      err.skipReason = "SKIPPED_DM_PHRASE_MISSING";
      throw err;
    }
    throw new Error(`Missing JUDGE_${judgeKey}_DM_PHRASE`);
  }
  await page.getByLabel("Recovery phrase").fill(phrase);
  await page.getByRole("button", { name: "Unlock Inbox" }).click();
  await messagesHeading.waitFor({ timeout: 20_000 });
  ctx.sessionPhrases.set(judgeKey, phrase);
  return { phrase };
}

export async function openAndVerifyThread(page, peerUsername) {
  await page.locator("#inbox-member").fill(peerUsername);
  await page.getByRole("button", { name: "Find member" }).click();
  const openBtn = page.getByRole("button", { name: "Open", exact: true });
  await openBtn.waitFor({ timeout: 10_000 });
  await openBtn.click();

  const convo = page.locator("section[aria-label^='Conversation with ']");
  await convo.waitFor({ timeout: 10_000 });

  const verifiedBtn = convo.getByRole("button", { name: "Verified" });
  const matchBtn = convo.getByRole("button", { name: "The codes match" });

  await Promise.race([
    verifiedBtn.waitFor({ timeout: 10_000 }),
    matchBtn.waitFor({ timeout: 10_000 }),
  ]);

  let safetyCodeText = "";
  if (await matchBtn.isVisible()) {
    safetyCodeText = ((await convo.locator("output").textContent()) || "").trim();
    await matchBtn.click();
    await verifiedBtn.waitFor({ timeout: 10_000 });
  } else {
    await verifiedBtn.click();
    safetyCodeText = ((await convo.locator("output").textContent()) || "").trim();
    await verifiedBtn.click();
  }

  await convo.locator("#encrypted-message").waitFor({ timeout: 10_000 });
  return { convo, safetyCodeText };
}


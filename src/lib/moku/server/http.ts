import "server-only";

import { NextResponse } from "next/server";
import { ZodError } from "zod";

export class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly retryAfter?: number,
  ) {
    super(message);
  }
}

export function fail(status: number, code: string, message: string): never {
  throw new HttpError(status, code, message);
}

export function json<T>(body: T, status = 200) {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
}

export function enforceOrigin(request: Request) {
  const appOrigin = process.env.APP_ORIGIN;
  const expected = appOrigin ? new URL(appOrigin).origin : new URL(request.url).origin;
  if (request.headers.get("origin") !== expected) {
    fail(403, "INVALID_ORIGIN", "This action must come from Moku.");
  }
}

export async function readBytes(request: Request, maxBytes: number, tooLarge: () => never) {
  if (Number(request.headers.get("content-length")) > maxBytes) tooLarge();
  if (!request.body) return Buffer.alloc(0);
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      length += value.length;
      if (length > maxBytes) {
        await reader.cancel();
        tooLarge();
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks, length);
}

export async function body(request: Request, maxBytes = 32_768): Promise<unknown> {
  if (!request.headers.get("content-type")?.includes("application/json")) {
    fail(415, "UNSUPPORTED_CONTENT_TYPE", "Send this request as JSON.");
  }
  try {
    const value = await readBytes(request, maxBytes, () => fail(413, "REQUEST_TOO_LARGE", "This request is too large."));
    return JSON.parse(value.toString("utf8"));
  } catch (error) {
    if (error instanceof HttpError) throw error;
    fail(400, "INVALID_JSON", "Enter a valid request.");
  }
}

export async function route(action: () => Response | Promise<Response>): Promise<Response> {
  try {
    return await action();
  } catch (error) {
    if (error instanceof ZodError) {
      return json({ error: { code: "INVALID_INPUT", message: error.issues[0]?.message ?? "Check the form and try again." } }, 400);
    }
    if (error instanceof HttpError) {
      const response = json({ error: { code: error.code, message: error.message } }, error.status);
      if (error.retryAfter !== undefined) response.headers.set("Retry-After", String(error.retryAfter));
      return response;
    }
    console.error("Moku request failed", error instanceof Error ? error.name : "UnknownError");
    return json({ error: { code: "SERVER_ERROR", message: "Something went wrong. Try again shortly." } }, 500);
  }
}

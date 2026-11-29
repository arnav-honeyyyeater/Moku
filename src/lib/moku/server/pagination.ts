import "server-only";

import { z } from "zod";
import { fail } from "./http";

const cursorParts = z.tuple([z.iso.datetime({ offset: true }), z.uuid()]);

export function pagination(request: Request) {
  const search = new URL(request.url).searchParams;
  const limit = z.coerce.number().int().min(1).max(50).parse(search.get("limit") ?? "20");
  const cursor = search.get("cursor");
  if (!cursor) return { limit, cursorArgs: {} };
  if (!/^[A-Za-z0-9_-]{1,180}$/.test(cursor)) fail(400, "INVALID_CURSOR", "This page cursor is invalid.");
  try {
    const [p_before, p_before_id] = cursorParts.parse(JSON.parse(Buffer.from(cursor, "base64url").toString("utf8")));
    return { limit, cursorArgs: { p_before, p_before_id } };
  } catch {
    fail(400, "INVALID_CURSOR", "This page cursor is invalid.");
  }
}

export function page<T extends { id: string; createdAt: string }>(rows: T[], limit: number) {
  const items = rows.slice(0, limit);
  const last = items.at(-1);
  return { items, nextCursor: rows.length > limit && last
    ? Buffer.from(JSON.stringify([last.createdAt, last.id])).toString("base64url") : null };
}

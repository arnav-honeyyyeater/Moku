import "server-only";

import { randomUUID } from "node:crypto";
import sharp from "sharp";
import { db } from "./db";
import { fail, HttpError, readBytes } from "./http";

const maxFileBytes = 3_000_000;
const maxOutputBytes = 1_048_576;
const maxPixels = 24_000_000;
const mediaBucket = "moku-media";
const documentBucket = "moku-documents";

export async function saveDocument(file: FormDataEntryValue, folder: string) {
  if (!(file instanceof File) || file.type !== "application/pdf" || file.size > maxFileBytes || file.size < 5) {
    fail(400, "INVALID_DOCUMENT", "Choose a PDF smaller than 3 MB.");
  }
  const bytes = Buffer.from(await file.arrayBuffer());
  if (bytes.subarray(0, 5).toString("ascii") !== "%PDF-") fail(400, "INVALID_DOCUMENT", "This is not a readable PDF.");
  const path = `${folder}/${randomUUID()}.pdf`;
  const { error } = await db().storage.from(documentBucket).upload(path, bytes, { contentType: "application/pdf", upsert: false });
  if (error) fail(503, "UPLOAD_FAILED", "The document could not be saved. Try again.");
  const name = file.name.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, 140) || "Study document.pdf";
  return { path, name };
}

export async function removeDocument(path: string | null) {
  if (path) await db().storage.from(documentBucket).remove([path]);
}

export async function serveDocument(path: string | null, name: string | null) {
  if (!path) fail(404, "NOT_FOUND", "This document could not be found.");
  const { data, error } = await db().storage.from(documentBucket).download(path);
  if (error || !data) fail(404, "NOT_FOUND", "This document could not be found.");
  return new Response(data, { headers: {
    "Content-Type": "application/pdf",
    "Content-Disposition": `attachment; filename="study-document.pdf"; filename*=UTF-8''${encodeURIComponent(name || "Study document.pdf").replace(/[!'()*]/g, (character) => `%${character.charCodeAt(0).toString(16)}`)}`,
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
  } });
}

export async function multipart(request: Request) {
  const contentType = request.headers.get("content-type");
  if (!contentType?.toLowerCase().startsWith("multipart/form-data;")) {
    fail(415, "UNSUPPORTED_CONTENT_TYPE", "Choose an image to upload.");
  }
  const bytes = await readBytes(request, maxFileBytes + 16_384, () => {
    fail(413, "IMAGE_TOO_LARGE", "Choose a photo smaller than 3 MB.");
  });
  try {
    return await new Response(bytes, { headers: { "Content-Type": contentType } }).formData();
  } catch {
    fail(400, "INVALID_INPUT", "The uploaded form was unreadable.");
  }
}

export async function saveImage(file: FormDataEntryValue | null, folder: string, size: number) {
  if (!(file instanceof Blob) || !file.size) fail(400, "INVALID_IMAGE", "Choose an image to upload.");
  if (file.size > maxFileBytes) fail(413, "IMAGE_TOO_LARGE", "Choose a photo smaller than 3 MB.");
  const source = await file.arrayBuffer();
  let output: Buffer;
  try {
    const image = sharp(Buffer.from(source), { failOn: "warning", limitInputPixels: maxPixels });
    const metadata = await image.metadata();
    if (!["jpeg", "png", "webp"].includes(metadata.format ?? "") || (metadata.pages ?? 1) > 1) {
      fail(415, "INVALID_IMAGE", "Choose a still JPEG, PNG, or WebP photo.");
    }
    output = await image.rotate().resize({ width: size, height: size, fit: "inside", withoutEnlargement: true })
      .webp({ quality: 81 }).toBuffer();
  } catch (error) {
    if (error instanceof HttpError) throw error;
    fail(400, "INVALID_IMAGE", "This image could not be read. Choose a different photo.");
  }
  if (output.length > maxOutputBytes) fail(413, "IMAGE_TOO_LARGE", "Choose a simpler or smaller photo.");
  const path = `${folder}/${randomUUID()}.webp`;
  const { error } = await db().storage.from(mediaBucket).upload(path, output, { contentType: "image/webp", upsert: false });
  if (error) fail(503, "MEDIA_UNAVAILABLE", "The image could not be uploaded. Try again shortly.");
  return path;
}

export async function removeImage(path: string | null) {
  if (!path) return;
  const { error } = await db().storage.from(mediaBucket).remove([path]);
  if (error) console.error("Moku media cleanup failed", error.name);
}

export async function serveImage(path: string | null) {
  if (!path) fail(404, "NOT_FOUND", "This image could not be found.");
  const { data, error } = await db().storage.from(mediaBucket).download(path);
  if (error || !data) fail(404, "NOT_FOUND", "This image could not be found.");
  return new Response(data, {
    headers: {
      "Content-Type": "image/webp",
      "Cache-Control": "private, no-store",
      "Cross-Origin-Resource-Policy": "same-origin",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

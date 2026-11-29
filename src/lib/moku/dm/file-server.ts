import 'server-only';
import { createHash } from 'node:crypto';
import { requireUser } from '@/lib/moku/server/auth';
import { db, rpc } from '@/lib/moku/server/db';
import { enforceOrigin, fail, json, readBytes, route } from '@/lib/moku/server/http';
import { limit } from '@/lib/moku/server/rate-limit';
import { DM_FILE_MAX } from './content';
import { dmUuid, requireDmEnabled } from './server';

const bucket = 'moku-encrypted-files';

function allowFiles(group = false) {
  requireDmEnabled();
  if (process.env.DM_MEDIA_ENABLED !== 'true' || (group && process.env.DM_GROUPS_ENABLED !== 'true')) {
    fail(404, 'file_missing', 'Attachment not found.');
  }
}

async function allowed(actor: string, thread: string, file: string | null, owner: string, group: boolean) {
  const access = await rpc(group ? 'moku_group_file_allowed' : 'moku_dm_file_allowed', {
    p_actor: actor, p_thread: thread, p_file: file, p_owner: owner,
  });
  if (!access) fail(404, 'file_missing', 'Attachment not found.');
}

async function cleanOldFiles(owner: string) {
  const expired: { id: string; path: string }[] = await rpc('moku_unlinked_dm_files', { p_actor: owner });
  if (!expired?.length) return;
  const client = db();
  const removed = await client.storage.from(bucket).remove(expired.map((file) => file.path));
  if (!removed.error) await client.from('dm_files').delete().eq('owner_id', owner).in('id', expired.map((file) => file.id));
}

type IdContext = { params: Promise<{ id: string }> };

export function storeEncryptedFile(request: Request, { params }: IdContext) {
  return route(async () => {
    const query = new URL(request.url).searchParams;
    const group = query.get('group') === 'true';
    allowFiles(group);
    enforceOrigin(request);
    const user = await requireUser();
    await limit(request, 'image', user.id);
    const id = dmUuid((await params).id);
    const thread = dmUuid(query.get('thread'));
    await allowed(user.id, thread, null, user.id, group);
    if (request.headers.get('content-type') !== 'application/octet-stream') fail(415, 'invalid_attachment', 'Send an encrypted file.');
    const bytes = await readBytes(request, DM_FILE_MAX + 16, () => fail(413, 'attachment_too_large', 'Choose a file no larger than 2 MB.'));
    if (bytes.length <= 16) fail(400, 'invalid_attachment', 'The encrypted file is empty.');
    const digest = createHash('sha256').update(bytes).digest('hex');
    const path = `${user.id}/${id}`;
    const client = db();
    const inserted = await client.from('dm_files').insert({
      id, owner_id: user.id, thread_id: thread, is_group: group, bytes: bytes.length, digest, path,
    });
    if (inserted.error?.code === '23505') {
      const saved = await client.from('dm_files').select('thread_id,is_group,digest').eq('id', id).eq('owner_id', user.id).maybeSingle();
      if (saved.error || saved.data?.thread_id !== thread || saved.data.is_group !== group || saved.data.digest !== digest) {
        fail(409, 'attachment_conflict', 'Choose the file again and retry.');
      }
    } else if (inserted.error) fail(503, 'attachment_unavailable', 'The attachment could not be saved. Try again.');
    // A retry can write only the same ciphertext, for the same sender and conversation.
    const upload = await client.storage.from(bucket).upload(path, bytes, {
      contentType: 'application/octet-stream', cacheControl: '0', upsert: true,
    });
    if (upload.error) fail(503, 'attachment_unavailable', 'The attachment could not be saved. Try again.');
    if (!inserted.error) await cleanOldFiles(user.id).catch(() => {});
    return json({ id }, 201);
  });
}

export function readEncryptedFile(request: Request, { params }: IdContext) {
  return route(async () => {
    allowFiles();
    const user = await requireUser();
    await limit(request, 'read', user.id);
    const id = dmUuid((await params).id);
    const client = db();
    const result = await client.from('dm_files').select('owner_id,thread_id,is_group,path').eq('id', id).maybeSingle();
    if (result.error) fail(503, 'attachment_unavailable', 'The attachment is unavailable. Try again.');
    if (!result.data) fail(404, 'file_missing', 'Attachment not found.');
    const file = result.data;
    allowFiles(file.is_group);
    await allowed(user.id, file.thread_id, id, file.owner_id, file.is_group);
    const download = await client.storage.from(bucket).download(file.path);
    if (download.error || !download.data) fail(404, 'file_missing', 'Attachment not found.');
    return new Response(download.data, { headers: {
      'Content-Type': 'application/octet-stream',
      'Content-Disposition': 'attachment',
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    } });
  });
}

import 'server-only';

import { db, rpc } from '@/lib/moku/server/db';
import { body as readBody, fail } from '@/lib/moku/server/http';
import { fromBase64Url } from './crypto';
import {
  DM_BACKUP_ITERATIONS, DM_MAX_TEXT_BYTES, DM_PAGE_SIZE, DM_VERSION,
  type DmEnvelope, type DmIdentity, type DmMember, type DmMessage, type DmPublicIdentity, type DmThread,
} from './types';

const identityColumns = 'user_id,key_id,public_key';
const backupColumns = `${identityColumns},version,backup_ciphertext,backup_iv,backup_salt,backup_iterations` as const;
const threadColumns = 'id,user_a,user_b,created_at,last_message_at,request_status,requested_by';
const messageColumns = 'thread_id,seq,client_id,sender_id,recipient_id,sender_key_id,recipient_key_id,version,iv,ciphertext,created_at';
const profileColumns = 'id,username,display_name,avatar_path';

type IdentityRow = { user_id: string; key_id: string; public_key: string };
type BackupRow = IdentityRow & { backup_ciphertext: string; backup_iv: string; backup_salt: string };
type ThreadRow = { id: string; user_a: string; user_b: string; last_message_at: string | null; request_status?: 'pending' | 'accepted' | 'declined'; requested_by?: string | null };
type ProfileRow = { id: string; username: string; display_name: string; avatar_path?: string | null };
type MessageRow = {
  thread_id: string; seq: number; client_id: string; sender_id: string; recipient_id: string;
  sender_key_id: string; recipient_key_id: string; iv: string; ciphertext: string; created_at: string;
};

export function requireDmEnabled() {
  if (process.env.DM_ENABLED !== 'true') fail(404, 'unavailable', 'Inbox is unavailable.');
}

export function dmUuid(value: unknown): string {
  if (typeof value !== 'string' || !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(value)) {
    fail(400, 'invalid_id', 'Invalid Inbox identifier.');
  }
  return value;
}

export function dmCursor(value: string | null): number | undefined {
  if (value === null) return undefined;
  if (!/^\d{1,8}$/.test(value) || Number(value) > 10_000_000) fail(400, 'invalid_cursor', 'Invalid message cursor.');
  return Number(value);
}

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail(400, 'invalid_body', 'Invalid Inbox request.');
  return value as Record<string, unknown>;
}

export async function dmRequestBody(request: Request) {
  return record(await readBody(request));
}

function encodedField(value: unknown, minimum: number, maximum = minimum): string {
  if (typeof value === 'string' && value.length <= Math.ceil(maximum * 4 / 3)) {
    try {
      const decoded = fromBase64Url(value);
      if (decoded.length >= minimum && decoded.length <= maximum) return value;
    } catch {
      // Invalid encoding and invalid length use the same response.
    }
  }
  fail(400, 'invalid_envelope', 'Invalid encrypted Inbox data.');
}

function publicIdentity(row: IdentityRow): DmPublicIdentity {
  return { userId: row.user_id, keyId: row.key_id, publicKey: row.public_key };
}

function backupIdentity(row: BackupRow): DmIdentity {
  return {
    ...publicIdentity(row), version: DM_VERSION,
    backup: {
      ciphertext: row.backup_ciphertext, iv: row.backup_iv,
      salt: row.backup_salt, iterations: DM_BACKUP_ITERATIONS,
    },
  };
}

function member(row: ProfileRow, identity: IdentityRow | undefined): DmMember {
  return { id: row.id, username: row.username, displayName: row.display_name, avatarUrl: row.avatar_path ? `/api/profile/avatar/${row.id}?v=${row.avatar_path}` : null, identity: identity ? publicIdentity(identity) : null };
}

async function ensureConnection(userId: string, peerId: string | undefined) {
  if (!peerId) return;
  const relationship = await rpc('moku_profile_relationship', { p_actor: userId, p_target: peerId });
  if (relationship?.unavailable) fail(404, 'thread_missing', 'Conversation not found.');
}

function message(row: MessageRow): DmMessage {
  return {
    threadId: row.thread_id, seq: row.seq, clientId: row.client_id,
    senderId: row.sender_id, recipientId: row.recipient_id,
    senderKeyId: row.sender_key_id, recipientKeyId: row.recipient_key_id,
    version: DM_VERSION, iv: row.iv, ciphertext: row.ciphertext, createdAt: row.created_at,
  };
}

function storeError(code?: string): never {
  if (code) console.error('Moku Inbox database request failed', code);
  fail(503, 'inbox_unavailable', 'Inbox is temporarily unavailable. Try again.');
}

export async function getIdentity(userId: string) {
  const { data, error } = await db().from('dm_identities').select(backupColumns).eq('user_id', userId).maybeSingle();
  if (error) storeError(error.code);
  return data ? backupIdentity(data) : null;
}

export async function createInboxIdentity(userId: string, input: unknown) {
  const candidate = record(input);
  const backup = record(candidate.backup);
  const keyId = dmUuid(candidate.keyId);
  if (candidate.userId !== userId || candidate.version !== DM_VERSION || backup.iterations !== DM_BACKUP_ITERATIONS) {
    fail(400, 'invalid_identity', 'Invalid Inbox identity.');
  }
  const publicKey = encodedField(candidate.publicKey, 65);
  try {
    const key = fromBase64Url(publicKey);
    if (key[0] !== 4) throw new Error('Unsupported public key format');
    await crypto.subtle.importKey('raw', key, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  } catch {
    fail(400, 'invalid_identity', 'Invalid Inbox public key.');
  }

  const row = {
    user_id: userId, key_id: keyId, public_key: publicKey, version: DM_VERSION,
    backup_ciphertext: encodedField(backup.ciphertext, 100, 768), backup_iv: encodedField(backup.iv, 12),
    backup_salt: encodedField(backup.salt, 16), backup_iterations: DM_BACKUP_ITERATIONS,
  };
  const { error } = await db().from('dm_identities').insert(row);
  if (!error) return backupIdentity(row);
  if (error.code !== '23505') storeError(error.code);
  const existing = await getIdentity(userId);
  if (existing && existing.keyId === keyId && existing.publicKey === publicKey
    && existing.backup.ciphertext === row.backup_ciphertext && existing.backup.iv === row.backup_iv
    && existing.backup.salt === row.backup_salt) return existing;
  fail(409, 'identity_exists', 'Your Inbox already has an identity. Use your saved recovery phrase.');
}

export async function findInboxMember(userId: string, username: string) {
  const lookup = username.trim().toLowerCase().replace(/^@/, '');
  if (!/^[a-z0-9_]{3,24}$/.test(lookup)) fail(400, 'invalid_username', 'Enter a member’s username.');
  const { data, error } = await db().from('profiles').select(profileColumns).eq('username', lookup).neq('id', userId).maybeSingle();
  if (error) storeError(error.code);
  if (!data) fail(404, 'member_missing', 'No member found with that username.');
  await ensureConnection(userId, data.id);
  const result = await db().from('dm_identities').select(identityColumns).eq('user_id', data.id).maybeSingle();
  if (result.error) storeError(result.error.code);
  return member(data, result.data ?? undefined);
}

export async function searchInboxPeople(actor: string, input: string) {
  const query = input.trim().replace(/^@/, '');
  if (query.length < 2 || query.length > 48) return [];
  const candidates: ProfileRow[] = await rpc('moku_dm_people', { p_actor: actor, p_query: query });
  if (!candidates?.length) return [];
  const result = await db().from('dm_identities').select(identityColumns).in('user_id', candidates.map(({ id }) => id));
  if (result.error) storeError(result.error.code);
  const identities = new Map(result.data.map((row) => [row.user_id, row]));
  return candidates.map((profile) => member(profile, identities.get(profile.id)));
}

export async function inboxPreviews(actor: string, threads: string[]) {
  if (!threads.length) return [];
  if (threads.length > 15) fail(400, 'invalid_requests', 'Choose up to 15 conversations.');
  const rows: MessageRow[] = await rpc('moku_dm_previews', { p_actor: actor, p_threads: threads.map(dmUuid) });
  return (rows ?? []).map(message);
}

async function mapThreads(rows: ThreadRow[], userId: string): Promise<DmThread[]> {
  if (!rows.length) return [];
  const peerId = (row: ThreadRow) => row.user_a === userId ? row.user_b : row.user_a;
  const ids = Array.from(new Set(rows.map(peerId)));
  const client = db();
  const [profiles, identities, summary] = await Promise.all([
    client.from('profiles').select(profileColumns).in('id', ids),
    client.from('dm_identities').select(identityColumns).in('user_id', ids),
    rpc('moku_dm_summaries', { p_actor: userId, p_threads: rows.map(({ id }) => id) }),
  ]);
  if (profiles.error || identities.error) storeError(profiles.error?.code ?? identities.error?.code);
  const byId = new Map(profiles.data.map((row) => [row.id, row]));
  const byAccount = new Map(identities.data.map((row) => [row.user_id, row]));
  return rows.flatMap((row) => {
    const profile = byId.get(peerId(row));
    const membership = summary?.[row.id];
    return profile && (membership || summary === undefined || summary === null) ? [{
      id: row.id, peer: member(profile, byAccount.get(profile.id)), lastMessageAt: row.last_message_at,
      requestStatus: row.request_status ?? 'accepted', requestedBy: row.requested_by ?? null,
      unread: membership?.unread ?? 0, deliveredSeq: membership?.deliveredSeq ?? 0, readSeq: membership?.readSeq ?? null,
      muted: membership?.muted ?? false, shareReceipts: membership?.shareReceipts ?? false,
    }] : [];
  });
}

export async function inboxThreads(userId: string) {
  const { data, error } = await db().from('dm_threads').select(threadColumns)
    .or(`user_a.eq.${userId},user_b.eq.${userId}`)
    .order('last_message_at', { ascending: false, nullsFirst: false })
    .order('created_at', { ascending: false }).limit(100);
  if (error) storeError(error.code);
  return mapThreads(data, userId);
}

export async function startThread(userId: string, peerId: string) {
  const { data, error } = await db().rpc('moku_start_dm', { p_actor: userId, p_peer: peerId })
    .single().overrideTypes<ThreadRow, { merge: false }>();
  if (error?.code === 'P0001') fail(409, 'identity_required', 'Both members need to set up Inbox before starting a conversation.');
  if (error?.code === 'P0002') fail(404, 'member_missing', 'Member not found.');
  if (error?.code === '22023') fail(400, 'invalid_member', 'Choose another member.');
  if (error || !data) storeError(error?.code);
  const [thread] = await mapThreads([data], userId);
  if (!thread) fail(404, 'thread_missing', 'Conversation not found.');
  return thread;
}

export async function readMessages(userId: string, threadId: string, after?: number, before?: number) {
  if (after !== undefined && before !== undefined) fail(400, 'invalid_cursor', 'Use a single message cursor.');
  const { data, error } = await db().from('dm_threads').select('id,user_a,user_b').eq('id', threadId)
    .or(`user_a.eq.${userId},user_b.eq.${userId}`).maybeSingle();
  if (error) storeError(error.code);
  if (!data) fail(404, 'thread_missing', 'Conversation not found.');
  await ensureConnection(userId, data.user_a === userId ? data.user_b : data.user_a);
  let query = db().from('dm_messages').select(messageColumns).eq('thread_id', threadId);
  if (after !== undefined) query = query.gt('seq', after);
  if (before !== undefined) query = query.lt('seq', before);
  const result = await query.order('seq', { ascending: after !== undefined }).limit(DM_PAGE_SIZE + 1);
  if (result.error) storeError(result.error.code);
  const page = result.data.slice(0, DM_PAGE_SIZE).map(message);
  return { messages: after === undefined ? page.reverse() : page, hasMore: result.data.length > DM_PAGE_SIZE };
}

export function readEnvelope(userId: string, input: unknown): DmEnvelope {
  const candidate = record(input);
  if (candidate.version !== DM_VERSION || candidate.senderId !== userId) fail(400, 'invalid_sender', 'Invalid message sender.');
  return {
    version: DM_VERSION, senderId: userId,
    threadId: dmUuid(candidate.threadId), clientId: dmUuid(candidate.clientId), recipientId: dmUuid(candidate.recipientId),
    senderKeyId: dmUuid(candidate.senderKeyId), recipientKeyId: dmUuid(candidate.recipientKeyId),
    iv: encodedField(candidate.iv, 12), ciphertext: encodedField(candidate.ciphertext, 17, DM_MAX_TEXT_BYTES + 16),
  };
}

export async function appendMessage(userId: string, input: unknown) {
  const envelope = readEnvelope(userId, input);
  const { data, error } = await db().rpc('moku_append_dm', {
    p_actor: userId, p_recipient: envelope.recipientId, p_thread: envelope.threadId, p_client: envelope.clientId,
    p_sender_key: envelope.senderKeyId, p_recipient_key: envelope.recipientKeyId, p_version: envelope.version,
    p_iv: envelope.iv, p_ciphertext: envelope.ciphertext,
  }).single().overrideTypes<MessageRow, { merge: false }>();
  if (error?.code === 'P0002') fail(404, 'thread_missing', 'Conversation not found.');
  if (error?.code === 'P0001') fail(409, 'identity_changed', 'An Inbox identity changed. Verify the safety code again.');
  if (error?.code === '23505') fail(409, 'message_conflict', 'This encrypted message conflicts with an existing message.');
  if (error?.code === '42501') fail(403, 'message_unavailable', 'This conversation cannot receive new messages right now.');
  if (error || !data) storeError(error?.code);
  return message(data);
}

export async function updateConversation(userId: string, input: Record<string, unknown>) {
  const threadId = dmUuid(input.threadId);
  const action = input.kind;
  if (action !== 'respond' && action !== 'ack' && action !== 'typing' && action !== 'mute' && action !== 'receipts') {
    fail(400, 'invalid_action', 'Choose a conversation action.');
  }
  const sequence = input.sequence;
  if (action === 'ack' && (typeof sequence !== 'number' || !Number.isInteger(sequence) || sequence < 1 || sequence > 10_000_000)) {
    fail(400, 'invalid_cursor', 'Invalid message cursor.');
  }
  await rpc('moku_dm_activity', { p_actor: userId, p_thread: threadId, p_action: action, p_value: input.value === true, p_seq: action === 'ack' ? sequence : null });
}

import type { DmEnvelope, DmGroup, DmGroupMessage, DmIdentity, DmMember, DmMessage, DmThread } from './types';

export class InboxError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

async function request<T>(query: Record<string, string> | URLSearchParams = {}, body?: object, endpoint = '/api/dm'): Promise<T> {
  const params = new URLSearchParams(query);
  const response = await fetch(`${endpoint}${params.size ? `?${params}` : ''}`, {
    cache: 'no-store',
    ...(body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}),
  });
  const data = await response.json().catch(() => null);
  if (response.status === 401) window.location.replace('/auth/login');
  if (!response.ok || !data) {
    throw new InboxError(data?.error?.message ?? data?.message ?? 'Inbox is temporarily unavailable. Try again.', response.status);
  }
  return data as T;
}

export const inboxApi = {
  identity: () => request<{ identity: DmIdentity | null }>({ resource: 'identity' }),
  setup: (identity: DmIdentity) => request<{ identity: DmIdentity }>({}, { action: 'setup', identity }),
  threads: () => request<{ threads: DmThread[] }>({ resource: 'threads' }),
  member: (username: string) => request<{ member: DmMember }>({ resource: 'member', username }),
  people: (q: string) => request<{ people: DmMember[] }>({ resource: 'people', q }),
  previews: (threads: string[]) => {
    const query = new URLSearchParams({ resource: 'previews' });
    threads.forEach((thread) => query.append('thread', thread));
    return request<{ messages: DmMessage[] }>(query);
  },
  start: (peerId: string) => request<{ thread: DmThread }>({}, { action: 'start', peerId }),
  messages: (threadId: string, cursor?: { after: number } | { before: number }) => {
    const query: Record<string, string> = { resource: 'messages', threadId };
    if (cursor && 'after' in cursor) query.after = String(cursor.after);
    if (cursor && 'before' in cursor) query.before = String(cursor.before);
    return request<{ messages: DmMessage[]; hasMore: boolean }>(query);
  },
  send: (envelope: DmEnvelope) => request<{ message: DmMessage }>({}, { action: 'send', envelope }),
  update: (threadId: string, kind: 'respond' | 'ack' | 'typing' | 'mute' | 'receipts', value = true, sequence?: number) =>
    request<{ saved: boolean }>({}, { action: 'conversation', threadId, kind, value, sequence }),
};

export const groupApi = {
  list: () => request<{ groups: DmGroup[] }>({}, undefined, '/api/dm/groups'),
  create: (name: string, memberIds: string[], requestId: string) =>
    request<{ group: DmGroup }>({}, { action: 'create', name, memberIds, requestId }, '/api/dm/groups'),
  manage: (groupId: string, kind: 'accept' | 'decline' | 'invite' | 'remove' | 'leave', memberId?: string) =>
    request<{ saved: boolean }>({}, { action: 'manage', groupId, kind, memberId }, '/api/dm/groups'),
  messages: (groupId: string, cursor?: { after: number } | { before: number }) => {
    const query: Record<string, string> = { resource: 'messages', groupId };
    if (cursor && 'after' in cursor) query.after = String(cursor.after);
    if (cursor && 'before' in cursor) query.before = String(cursor.before);
    return request<{ messages: DmGroupMessage[]; hasMore: boolean }>(query, undefined, '/api/dm/groups');
  },
  send: (groupId: string, revision: number, clientId: string, copies: DmEnvelope[]) =>
    request<{ seq: number }>({}, { action: 'send', groupId, revision, clientId, copies }, '/api/dm/groups'),
  acknowledge: (groupId: string, seq: number) =>
    request<{ saved: boolean }>({}, { action: 'ack', groupId, seq }, '/api/dm/groups'),
};

export function inboxError(error: unknown) {
  return error instanceof Error ? error.message : 'Inbox is temporarily unavailable. Try again.';
}

export async function uploadEncryptedFile(id: string, thread: string, ciphertext: ArrayBuffer, group = false) {
  const query = new URLSearchParams({ thread, ...(group ? { group: 'true' } : {}) });
  const response = await fetch(`/api/dm/files/${id}?${query}`, {
    method: 'PUT', headers: { 'Content-Type': 'application/octet-stream' }, body: ciphertext,
  });
  if (!response.ok) {
    const data = await response.json().catch(() => null);
    throw new InboxError(data?.error?.message ?? 'Could not upload the attachment. Try again.', response.status);
  }
}

export async function fetchEncryptedFile(id: string, signal?: AbortSignal) {
  const response = await fetch(`/api/dm/files/${id}`, { cache: 'no-store', signal });
  if (!response.ok) throw new InboxError('That attachment is unavailable.', response.status);
  return response.arrayBuffer();
}

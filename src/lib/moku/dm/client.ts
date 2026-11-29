import type { DmEnvelope, DmIdentity, DmMember, DmMessage, DmThread } from './types';

export class InboxError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

async function request<T>(query: Record<string, string> = {}, body?: object): Promise<T> {
  const params = new URLSearchParams(query);
  const response = await fetch(`/api/dm${params.size ? `?${params}` : ''}`, {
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

export function inboxError(error: unknown) {
  return error instanceof Error ? error.message : 'Inbox is temporarily unavailable. Try again.';
}

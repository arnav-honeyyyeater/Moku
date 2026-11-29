'use client';

import { useEffect, useState } from 'react';
import { createClient, type RealtimeChannel } from '@supabase/supabase-js';
import { DM_VERSION, type DmMessage } from './types';

type Connection = 'connecting' | 'live' | 'checking' | 'offline';
type Token = { accessToken: string; expiresAt: number };

function broadcastMessage(payload: unknown, accountId: string): DmMessage | undefined {
  if (!payload || typeof payload !== 'object' || !('message' in payload)) return;
  const value = payload.message as Partial<DmMessage> | null;
  if (!value || value.version !== DM_VERSION || typeof value.seq !== 'number' || !Number.isSafeInteger(value.seq)
    || value.seq < 1 || value.seq > 10_000_000 || (value.senderId !== accountId && value.recipientId !== accountId)) return;
  const ids = [value.threadId, value.clientId, value.senderId, value.recipientId, value.senderKeyId, value.recipientKeyId];
  if (ids.some((id) => typeof id !== 'string' || !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(id))) return;
  if (typeof value.iv !== 'string' || !/^[A-Za-z0-9_-]{16}$/.test(value.iv)
    || typeof value.ciphertext !== 'string' || !/^[A-Za-z0-9_-]{23,10688}$/.test(value.ciphertext)
    || typeof value.createdAt !== 'string' || !Number.isFinite(Date.parse(value.createdAt))) return;
  return value as DmMessage;
}

export function useInboxRealtime(userId: string, sync: (message?: DmMessage) => void, typing?: (threadId: string) => void) {
  const [connection, setConnection] = useState<Connection>('connecting');

  useEffect(() => {
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
    let channel: RealtimeChannel | undefined;
    let reconnect: ReturnType<typeof setTimeout> | undefined;
    let alive = true;
    let isLive = false;
    let connecting = false;
    let attempts = 0;
    let token: Token | null = null;
    let fetching: Promise<string | null> | null = null;

    async function accessToken(): Promise<string | null> {
      if (!alive) return null;
      if (token && token.expiresAt > Date.now() / 1000 + 60) return token.accessToken;
      fetching ??= fetch('/api/auth/realtime-token', { cache: 'no-store' }).then(async (response) => {
        if (!response.ok) return null;
        const value = await response.json() as Token;
        if (!alive || typeof value.accessToken !== 'string' || !Number.isFinite(value.expiresAt)) return null;
        token = value;
        return value.accessToken;
      }).catch(() => null).finally(() => { fetching = null; });
      return fetching;
    }

    const client = url && key ? createClient(url, key, { accessToken }) : null;

    async function connect() {
      if (!alive || !client || !navigator.onLine || connecting) return;
      connecting = true;
      try {
        if (channel) {
          const previous = channel;
          channel = undefined;
          await client.removeChannel(previous);
        }
        if (!alive) return;
        const authToken = await accessToken();
        if (!authToken) {
          retry();
          return;
        }
        await client.realtime.setAuth(authToken);
        if (!alive) return;
        const joined = client.channel(`moku:user:${userId}`, { config: { private: true } });
        channel = joined;
        joined.on('broadcast', { event: 'dm:changed' }, ({ payload }) => {
          if (alive) sync(broadcastMessage(payload, userId));
        }).on('broadcast', { event: 'dm:typing' }, ({ payload }) => {
          if (alive && typeof payload?.threadId === 'string' && payload.actorId !== userId) typing?.(payload.threadId);
        }).subscribe((state) => {
          if (!alive || channel !== joined) return;
          if (state === 'SUBSCRIBED') {
            isLive = true;
            attempts = 0;
            clearTimeout(reconnect);
            setConnection('live');
            sync();
          } else if (state === 'CHANNEL_ERROR' || state === 'TIMED_OUT' || state === 'CLOSED') {
            retry();
          }
        });
      } finally {
        connecting = false;
      }
    }

    function retry() {
      if (!alive) return;
      isLive = false;
      setConnection(navigator.onLine ? 'checking' : 'offline');
      clearTimeout(reconnect);
      reconnect = setTimeout(() => { void connect().catch(retry); }, Math.min(30_000, 3_000 * 2 ** attempts++));
    }

    function resume() {
      if (document.visibilityState !== 'visible') return;
      sync();
      if (!isLive && client) {
        clearTimeout(reconnect);
        void connect().catch(retry);
      }
    }

    function offline() {
      isLive = false;
      setConnection('offline');
    }

    if (!navigator.onLine) setConnection('offline');
    else if (client) void connect().catch(retry);
    else setConnection('checking');
    const poll = setInterval(() => {
      if (navigator.onLine && document.visibilityState === 'visible') sync();
    }, 25_000);
    window.addEventListener('online', resume);
    window.addEventListener('offline', offline);
    document.addEventListener('visibilitychange', resume);
    return () => {
      alive = false;
      token = null;
      clearTimeout(reconnect);
      clearInterval(poll);
      window.removeEventListener('online', resume);
      window.removeEventListener('offline', offline);
      document.removeEventListener('visibilitychange', resume);
      if (client) void client.removeAllChannels();
    };
  }, [userId, sync, typing]);

  return connection;
}

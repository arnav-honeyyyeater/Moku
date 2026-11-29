'use client';

import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { LockKeyhole, MessageCircle, Search } from 'lucide-react';
import { inboxApi, inboxError } from '@/lib/moku/dm/client';
import { loadDeviceIdentity } from '@/lib/moku/dm/device';
import { useInboxRealtime } from '@/lib/moku/dm/realtime';
import type { DmDeviceIdentity, DmIdentity, DmMember, DmMessage, DmThread } from '@/lib/moku/dm/types';
import { PersonAvatar } from '@/components/moku/person-avatar';
import { Conversation } from './conversation';
import { IdentityGate } from './identity-gate';
import styles from './inbox.module.css';

export function Inbox({ accountId, recipient, target, draft }: { accountId: string; recipient?: string; target?: string; draft?: string }) {
  const [identity, setIdentity] = useState<DmIdentity | null>(null);
  const [device, setDevice] = useState<DmDeviceIdentity | null>(null);
  const [loading, setLoading] = useState(true);
  const [issue, setIssue] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setIssue('');
    try {
      if (!globalThis.crypto?.subtle || !globalThis.indexedDB) {
        throw new Error('Encrypted Inbox requires HTTPS and a browser with Web Crypto and IndexedDB.');
      }
      const [remote, local] = await Promise.all([inboxApi.identity(), loadDeviceIdentity(accountId)]);
      setIdentity(remote.identity);
      const matches = remote.identity && local && local.userId === accountId && local.keyId === remote.identity.keyId
        && local.publicKey === remote.identity.publicKey && local.privateKey.type === 'private' && !local.privateKey.extractable;
      setDevice(matches ? local : null);
    } catch (error) {
      setIssue(inboxError(error));
    } finally {
      setLoading(false);
    }
  }, [accountId]);

  useEffect(() => { void load(); }, [load]);

  if (loading) return <div className={`moku-panel ${styles.gate}`} role="status">Opening Inbox…</div>;
  if (issue) return <div className={`moku-panel ${styles.gate}`}><p role="alert">{issue}</p>
    <button type="button" className="moku-button" onClick={() => void load()}>Try again</button></div>;
  if (!device) return <IdentityGate accountId={accountId} identity={identity} onReady={setDevice} onReload={() => void load()} />;
  return <Workspace device={device} recipient={recipient} target={target} draft={draft} />;
}

function Workspace({ device, recipient, target, draft }: { device: DmDeviceIdentity; recipient?: string; target?: string; draft?: string }) {
  const [threads, setThreads] = useState<DmThread[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(target ?? null);
  const [refresh, setRefresh] = useState(0);
  const [delivered, setDelivered] = useState<DmMessage>();
  const [query, setQuery] = useState(recipient ?? '');
  const [found, setFound] = useState<DmMember | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [listIssue, setListIssue] = useState('');
  const [searchIssue, setSearchIssue] = useState('');
  const [typingThread, setTypingThread] = useState<string>();
  const typingTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const listRequest = useRef(0);
  const searchRequest = useRef(0);
  const selected = threads.find((thread) => thread.id === selectedId);

  const reload = useCallback(async () => {
    const requestId = ++listRequest.current;
    try {
      const { threads } = await inboxApi.threads();
      if (requestId !== listRequest.current) return;
      setThreads(threads);
      setListIssue('');
    } catch (error) {
      if (requestId === listRequest.current) setListIssue(inboxError(error));
    } finally {
      if (requestId === listRequest.current) setLoaded(true);
    }
  }, []);

  const sync = useCallback((message?: DmMessage) => {
    void reload();
    if (message) setDelivered(message);
    else setRefresh((previous) => previous + 1);
  }, [reload]);

  const onTyping = useCallback((threadId: string) => {
    clearTimeout(typingTimer.current);
    setTypingThread(threadId);
    typingTimer.current = setTimeout(() => setTypingThread(undefined), 6500);
  }, []);
  const connection = useInboxRealtime(device.userId, sync, onTyping);
  useEffect(() => () => clearTimeout(typingTimer.current), []);

  useEffect(() => { void reload(); }, [reload]);

  const lookup = useCallback(async (value: string) => {
    const requestId = ++searchRequest.current;
    setFound(null);
    setSearchIssue('');
    setBusy(true);
    try {
      const { member } = await inboxApi.member(value);
      if (requestId === searchRequest.current) setFound(member);
    } catch (error) {
      if (requestId === searchRequest.current) setSearchIssue(inboxError(error));
    } finally {
      if (requestId === searchRequest.current) setBusy(false);
    }
  }, []);

  useEffect(() => {
    if (recipient) {
      setQuery(recipient);
      void lookup(recipient);
    }
  }, [lookup, recipient]);

  function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (query.trim()) void lookup(query);
  }

  async function start() {
    if (!found?.identity || busy) return;
    setBusy(true);
    setSearchIssue('');
    try {
      const existing = threads.find((thread) => thread.peer.id === found.id);
      const thread = existing ?? (await inboxApi.start(found.id)).thread;
      ++listRequest.current;
      setThreads((previous) => [thread, ...previous.filter((entry) => entry.id !== thread.id)]);
      setSelectedId(thread.id);
      setFound(null);
      setQuery('');
      setLoaded(true);
      void reload();
    } catch (error) {
      setSearchIssue(inboxError(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={`moku-panel ${styles.workspace}`} data-conversation-open={Boolean(selected)}>
      <section className={styles.sidebar} aria-label="Conversations">
        <div className={styles.sidebarHead}>
          <h2>Messages</h2>
          <span className={styles.connection} role="status" data-live={connection === 'live'}>
            {connection === 'live' ? 'Live' : connection === 'offline' ? 'Offline' : connection === 'checking' ? 'Checking for updates' : 'Connecting…'}
          </span>
        </div>
        <form className={styles.search} onSubmit={search}>
          <label htmlFor="inbox-member" className={styles.visuallyHidden}>Member username</label>
          <input id="inbox-member" className="moku-input" value={query} maxLength={32} autoComplete="off"
            autoCapitalize="none" spellCheck={false} placeholder="Find by username" disabled={busy}
            onChange={(event) => { setQuery(event.target.value); setFound(null); }} />
          <button type="submit" className="moku-button" disabled={!query.trim() || busy} aria-label="Find member"><Search size={15} aria-hidden /></button>
        </form>
        {busy && !found && <p className={styles.subtle} role="status">Finding member…</p>}
        {searchIssue && <p className="moku-error" role="alert">{searchIssue}</p>}
        {found && <div className={styles.searchResult}>
          <span><strong>{found.displayName}</strong><small>@{found.username}</small></span>
          {found.identity ? <button type="button" className="moku-button" disabled={busy}
            onClick={() => void start()}>{busy ? 'Opening…' : 'Open'}</button>
            : <small className={styles.subtle}>Inbox setup pending</small>}
        </div>}
        {listIssue && <div className={styles.loadIssue} role="alert"><span>{listIssue}</span>
          <button type="button" className="moku-button" onClick={() => sync()}>Retry</button></div>}
        {!loaded && <p className={styles.notice} role="status">Loading conversations…</p>}
        {loaded && !threads.length && !listIssue && <p className={styles.notice}>Find a member to start a conversation.</p>}
        <ul className={styles.threadList}>
          {threads.filter(({ peer }) => !query.trim() || `${peer.displayName} ${peer.username}`.toLowerCase().includes(query.trim().toLowerCase())).map((thread) => <li key={thread.id}>
            <button type="button" className={styles.threadButton} aria-pressed={thread.id === selectedId}
              onClick={() => setSelectedId(thread.id)}>
              <PersonAvatar person={thread.peer} size="sm" />
              <span><strong>{thread.peer.displayName}</strong><small>{thread.requestStatus === 'pending' ? 'Message request' : thread.requestStatus === 'declined' ? 'Request declined' : thread.lastMessageAt ? 'Encrypted conversation' : `@${thread.peer.username}`}</small></span>
              {!!thread.unread && <small className="moku-unread-count" aria-label={`${thread.unread} unread`}>{thread.unread}</small>}
            </button>
          </li>)}
        </ul>
      </section>
      {selected ? <Conversation key={`${selected.id}:${selected.peer.identity?.keyId}:${selected.peer.identity?.publicKey}`}
        thread={selected} device={device} refresh={refresh} delivered={delivered} close={() => setSelectedId(null)} onThreadChange={reload}
        typing={typingThread === selected.id} initialText={draft} />
        : <div className={styles.blank}>
          <span className={styles.gateIcon}><MessageCircle aria-hidden /></span>
          <h2>{draft ? 'Choose a conversation to share this link' : 'Open a conversation'}</h2>
          <p><LockKeyhole size={14} aria-hidden /> Messages are end-to-end encrypted</p>
        </div>}
    </div>
  );
}

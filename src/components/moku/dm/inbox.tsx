'use client';

import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { LockKeyhole, MessageCircle, Search, UsersRound } from 'lucide-react';
import { groupApi, inboxApi, inboxError } from '@/lib/moku/dm/client';
import { previewOf } from '@/lib/moku/dm/content';
import { decryptMessage, safetyCode } from '@/lib/moku/dm/crypto';
import { loadDeviceIdentity, loadSafetyPin } from '@/lib/moku/dm/device';
import { useInboxRealtime } from '@/lib/moku/dm/realtime';
import type { DmDeviceIdentity, DmGroup, DmIdentity, DmMember, DmMessage, DmThread } from '@/lib/moku/dm/types';
import { PersonAvatar } from '@/components/moku/person-avatar';
import { Conversation } from './conversation';
import { GroupChat, NewGroup } from './group-chat';
import { IdentityGate } from './identity-gate';
import styles from './inbox.module.css';

export function Inbox({ accountId, recipient, target, draft, mediaEnabled, groupsEnabled }: {
  accountId: string; recipient?: string; target?: string; draft?: string; mediaEnabled: boolean; groupsEnabled: boolean;
}) {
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
  return <Workspace device={device} recipient={recipient} target={target} draft={draft} mediaEnabled={mediaEnabled} groupsEnabled={groupsEnabled} />;
}

function previewStamp(thread: DmThread, revision: number) {
  return `${thread.lastMessageAt}:${thread.peer.identity?.keyId}:${thread.peer.identity?.publicKey}:${revision}`;
}

function useThreadPreviews(threads: DmThread[], device: DmDeviceIdentity, revision: number) {
  const [cache, setCache] = useState<Record<string, { stamp: string; text: string }>>({});
  useEffect(() => {
    let active = true;
    const pending = threads.filter((thread) => thread.lastMessageAt && thread.peer.identity && thread.requestStatus === 'accepted')
      .slice(0, 15).filter((thread) => cache[thread.id]?.stamp !== previewStamp(thread, revision));
    if (!pending.length) return;

    async function load() {
      const updates = Object.fromEntries(pending.map((thread) => [thread.id, { stamp: previewStamp(thread, revision), text: '' }]));
      try {
        const peers = new Map<string, NonNullable<DmMember['identity']>>();
        await Promise.all(pending.map(async (thread) => {
          const peer = thread.peer.identity!;
          const [code, pin] = await Promise.all([safetyCode(device, peer), loadSafetyPin(device.userId, peer.userId)]);
          if (code === pin) peers.set(thread.id, peer);
        }));
        if (!active) return;
        if (peers.size) {
          const { messages } = await inboxApi.previews([...peers.keys()]);
          for (const message of messages) {
            const peer = peers.get(message.threadId);
            if (!peer || updates[message.threadId].text) continue;
            try {
              const text = previewOf(await decryptMessage(message, device, peer));
              if (text) updates[message.threadId].text = message.senderId === device.userId ? `You: ${text}` : text;
            } catch { /* A failed or unverified preview stays private. */ }
          }
        }
      } catch { /* A preview error does not block the conversation list. */ }
      if (active) setCache((current) => ({ ...current, ...updates }));
    }
    void load();
    return () => { active = false; };
  }, [threads, device, cache, revision]);

  return (thread: DmThread) => cache[thread.id]?.stamp === previewStamp(thread, revision) ? cache[thread.id].text : '';
}

function Workspace({ device, recipient, target, draft, mediaEnabled, groupsEnabled }: {
  device: DmDeviceIdentity; recipient?: string; target?: string; draft?: string; mediaEnabled: boolean; groupsEnabled: boolean;
}) {
  const [threads, setThreads] = useState<DmThread[]>([]);
  const [groups, setGroups] = useState<DmGroup[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(target ?? null);
  const [refresh, setRefresh] = useState(0);
  const [delivered, setDelivered] = useState<DmMessage>();
  const [query, setQuery] = useState(recipient ?? '');
  const [found, setFound] = useState<DmMember[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [finding, setFinding] = useState(false);
  const [searched, setSearched] = useState('');
  const [opening, setOpening] = useState<string>();
  const [listIssue, setListIssue] = useState('');
  const [searchIssue, setSearchIssue] = useState('');
  const [typingThread, setTypingThread] = useState<string>();
  const typingTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const listRequest = useRef(0);
  const searchRequest = useRef(0);
  const selected = threads.find((thread) => thread.id === selectedId);
  const selectedGroup = groups.find((group) => group.id === selectedId);
  const [previewRevision, setPreviewRevision] = useState(0);
  const preview = useThreadPreviews(threads, device, previewRevision);
  const term = query.trim().replace(/^@/, '').toLowerCase();
  const matchingGroups = groups.filter(({ name }) => name.toLowerCase().includes(term));
  const matchingThreads = threads.filter(({ peer }) => `${peer.displayName} ${peer.username}`.toLowerCase().includes(term));
  const groupRead = useCallback((id: string) => setGroups((current) => current.map((group) => group.id === id ? { ...group, unread: 0 } : group)), []);

  useEffect(() => { if (target) setSelectedId(target); }, [target]);

  function close() {
    setSelectedId(null);
    requestAnimationFrame(() => document.getElementById(`dm-thread-${selectedId}`)?.focus());
  }

  const reload = useCallback(async () => {
    const requestId = ++listRequest.current;
    try {
      const [direct, groupList] = await Promise.allSettled([
        inboxApi.threads(), groupsEnabled ? groupApi.list() : Promise.resolve({ groups: [] }),
      ]);
      if (requestId !== listRequest.current) return;
      if (direct.status === 'fulfilled') setThreads(direct.value.threads);
      if (groupList.status === 'fulfilled') setGroups(groupList.value.groups);
      setListIssue(direct.status === 'rejected' ? inboxError(direct.reason)
        : groupList.status === 'rejected' ? inboxError(groupList.reason) : '');
    } catch (error) {
      if (requestId === listRequest.current) setListIssue(inboxError(error));
    } finally {
      if (requestId === listRequest.current) setLoaded(true);
    }
  }, [groupsEnabled]);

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
    const term = value.trim().replace(/^@/, '').toLowerCase();
    if (term.length < 2) return;
    const requestId = ++searchRequest.current;
    setSearchIssue('');
    setFinding(true);
    try {
      const { people } = await inboxApi.people(value);
      if (requestId === searchRequest.current) {
        const exact = people.find((person) => person.username === term);
        setFound(exact ? [exact] : people);
        setSearched(term);
      }
    } catch (error) {
      if (requestId === searchRequest.current) setSearchIssue(inboxError(error));
    } finally {
      if (requestId === searchRequest.current) setFinding(false);
    }
  }, []);

  useEffect(() => {
    if (query.trim().replace(/^@/, '').length < 2) return;
    const timer = window.setTimeout(() => void lookup(query), 320);
    return () => window.clearTimeout(timer);
  }, [lookup, query]);

  useEffect(() => { if (recipient) setQuery(recipient); }, [recipient]);

  function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (query.trim()) void lookup(query);
  }

  async function start(person: DmMember) {
    if (!person.identity || opening) return;
    setOpening(person.id);
    setSearchIssue('');
    try {
      const existing = threads.find((thread) => thread.peer.id === person.id);
      const thread = existing ?? (await inboxApi.start(person.id)).thread;
      ++listRequest.current;
      setThreads((previous) => [thread, ...previous.filter((entry) => entry.id !== thread.id)]);
      setSelectedId(thread.id);
      ++searchRequest.current;
      setFinding(false);
      setFound([]);
      setQuery('');
      setLoaded(true);
      void reload();
    } catch (error) {
      setSearchIssue(inboxError(error));
    } finally {
      setOpening(undefined);
    }
  }

  return (
    <div className={`moku-panel moku-message-workspace ${styles.workspace}`} data-conversation-open={Boolean(selected || selectedGroup)}>
      <section className={styles.sidebar} aria-label="Conversations">
        <div className={styles.sidebarHead}>
          <h2>Messages</h2>
          {groupsEnabled && <NewGroup onCreated={(group) => { setGroups((current) => [group, ...current.filter(({ id }) => id !== group.id)]); setSelectedId(group.id); void reload(); }} />}
          <span className={styles.connection} role="status" data-live={connection === 'live'}>
            {connection === 'live' ? 'Live' : connection === 'offline' ? 'Offline' : connection === 'checking' ? 'Checking for updates' : 'Connecting…'}
          </span>
        </div>
        <form className={styles.search} onSubmit={search}>
          <label htmlFor="inbox-member" className={styles.visuallyHidden}>Member username or name</label>
          <input id="inbox-member" className="moku-input" value={query} maxLength={48} autoComplete="off"
            autoCapitalize="none" spellCheck={false} placeholder="Search names or @handles"
            onChange={(event) => {
              ++searchRequest.current;
              setFinding(false);
              setQuery(event.target.value);
              setSearched('');
              setFound([]);
              setSearchIssue('');
            }} />
          <button type="submit" className="moku-button" disabled={term.length < 2} aria-label="Find member"><Search size={15} aria-hidden /></button>
        </form>
        {finding && !found.length && <p className={styles.subtle} role="status">Searching…</p>}
        {searchIssue && <p className="moku-error" role="alert">{searchIssue}</p>}
        {!finding && !searchIssue && term.length >= 2 && searched === term && !found.length && !matchingGroups.length && !matchingThreads.length
          && <p className={styles.notice} role="status">No people or conversations found.</p>}
        {!!found.length && <ul className={styles.searchResults} aria-label="People">{found.map((person) => <li className={styles.searchResult} key={person.id}>
          <PersonAvatar person={person} size="sm" />
          <span><strong>{person.displayName}</strong><small>@{person.username}</small></span>
          {person.identity ? <button type="button" className="moku-button" disabled={!!opening}
            onClick={() => void start(person)}>{opening === person.id ? 'Opening…' : 'Open'}</button>
            : <small className={styles.subtle}>Messages unavailable</small>}
        </li>)}</ul>}
        {listIssue && <div className={styles.loadIssue} role="alert"><span>{listIssue}</span>
          <button type="button" className="moku-button" onClick={() => sync()}>Retry</button></div>}
        {!loaded && <p className={styles.notice} role="status">Loading conversations…</p>}
        {loaded && !threads.length && !groups.length && !listIssue && !query && <p className={styles.notice}>Search for someone to start a chat.</p>}
        <ul className={styles.threadList}>
          {matchingGroups.map((group) => <li key={group.id}>
            <button type="button" id={`dm-thread-${group.id}`} className={styles.threadButton} aria-pressed={group.id === selectedId}
              onClick={() => setSelectedId(group.id)}>
              <span className={styles.groupAvatar}><UsersRound size={17} aria-hidden="true" /></span>
              <span className={styles.threadText}><strong>{group.name}</strong><small>{group.state === 'invited' ? 'Group invitation' : 'Group chat'}</small></span>
              {!!group.unread && <small className="moku-unread-count" aria-label={`${group.unread} unread`}>{group.unread}</small>}
            </button>
          </li>)}
          {matchingThreads.map((thread) => <li key={thread.id}>
            <button type="button" id={`dm-thread-${thread.id}`} className={styles.threadButton} aria-pressed={thread.id === selectedId}
              onClick={() => setSelectedId(thread.id)}>
              <PersonAvatar person={thread.peer} size="sm" />
              <span className={styles.threadText}><strong>{thread.peer.displayName}</strong><small>{thread.requestStatus === 'pending'
                ? thread.requestedBy === device.userId ? 'Request sent' : 'Message request'
                : thread.requestStatus === 'declined' ? 'Request declined' : preview(thread) || (thread.lastMessageAt ? 'Encrypted message' : `@${thread.peer.username}`)}</small></span>
              {!!thread.unread && <small className="moku-unread-count" aria-label={`${thread.unread} unread`}>{thread.unread}</small>}
            </button>
          </li>)}
        </ul>
      </section>
      {selectedGroup ? <GroupChat key={selectedGroup.id} group={selectedGroup} device={device} close={close} onChange={reload}
        onRead={groupRead} refresh={refresh} mediaEnabled={mediaEnabled} initialText={draft} />
        : selected ? <Conversation key={`${selected.id}:${selected.peer.identity?.keyId}:${selected.peer.identity?.publicKey}`}
        thread={selected} device={device} refresh={refresh} delivered={delivered} close={close}
        onThreadChange={reload} mediaEnabled={mediaEnabled} onVerified={() => setPreviewRevision((value) => value + 1)}
        typing={typingThread === selected.id} initialText={draft} />
        : <div className={styles.blank}>
          <span className={styles.gateIcon}><MessageCircle aria-hidden /></span>
          <h2>{draft ? 'Choose a conversation to share this link' : 'Open a conversation'}</h2>
          <p><LockKeyhole size={14} aria-hidden /> Messages are end-to-end encrypted</p>
        </div>}
    </div>
  );
}

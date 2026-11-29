'use client';

import { Fragment, useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { ChevronLeft, Plus, Send, UsersRound, X } from 'lucide-react';
import { PersonAvatar } from '@/components/moku/person-avatar';
import { groupApi, inboxApi, inboxError, uploadEncryptedFile } from '@/lib/moku/dm/client';
import { contentOf, encodeContent } from '@/lib/moku/dm/content';
import { decryptMessage, encryptMessage, safetyCode } from '@/lib/moku/dm/crypto';
import { loadSafetyPin, saveSafetyPin } from '@/lib/moku/dm/device';
import { encryptFile } from '@/lib/moku/dm/file-crypto';
import type { DmDeviceIdentity, DmEnvelope, DmGroup, DmGroupMessage, DmMember, DmPublicIdentity } from '@/lib/moku/dm/types';
import { AttachmentPicker, MessageAttachment } from './attachment';
import styles from './inbox.module.css';

function PeoplePicker({ exclude, onPick }: { exclude: string[]; onPick: (person: DmMember) => void }) {
  const [search, setSearch] = useState('');
  const [matches, setMatches] = useState<DmMember[]>([]);
  const [ready, setReady] = useState(false);
  const [issue, setIssue] = useState('');
  useEffect(() => {
    const query = search.trim().replace(/^@/, '');
    if (query.length < 2) return;
    let active = true;
    const timer = window.setTimeout(async () => {
      try {
        const { people } = await inboxApi.people(query);
        if (active) { setMatches(people); setReady(true); setIssue(''); }
      } catch (error) {
        if (active) { setIssue(inboxError(error)); setReady(true); }
      }
    }, 300);
    return () => { active = false; window.clearTimeout(timer); };
  }, [search]);
  const options = matches.filter((person) => person.identity && !exclude.includes(person.id));
  return <div className={styles.groupPicker}>
    <label>Add people<input type="search" className="moku-input" value={search} maxLength={48}
      placeholder="Search names or @handles" autoComplete="off" onKeyDown={(event) => {
        if (event.key === 'Enter') event.preventDefault();
      }} onChange={(event) => { setMatches([]); setReady(false); setIssue(''); setSearch(event.currentTarget.value); }} /></label>
    {issue && <p role="alert" className="moku-error">{issue}</p>}
    {search.trim() && ready && !options.length && !issue && <p className={styles.subtle}>No eligible people found.</p>}
    {!!options.length && <ul className={styles.searchResults}>
      {options.map((person) => <li className={styles.searchResult} key={person.id}>
        <PersonAvatar size="sm" person={person} />
        <span><strong>{person.displayName}</strong><small>@{person.username}</small></span>
        <button type="button" className="moku-button" aria-label={`Add ${person.displayName}`} onClick={() => {
          onPick(person);
          setSearch('');
          setMatches([]);
        }}>Add</button>
      </li>)}
    </ul>}
  </div>;
}

export function NewGroup({ onCreated }: { onCreated: (group: DmGroup) => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const nextRequest = useRef<string>(null);
  const [title, setTitle] = useState('');
  const [people, setPeople] = useState<DmMember[]>([]);
  const [busy, setBusy] = useState(false);
  const [issue, setIssue] = useState('');

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!title.trim() || people.length < 2 || busy) return;
    setIssue('');
    setBusy(true);
    try {
      nextRequest.current ??= crypto.randomUUID();
      const { group } = await groupApi.create(title, people.map(({ id }) => id), nextRequest.current);
      dialog.current?.close();
      setTitle('');
      setPeople([]);
      nextRequest.current = null;
      onCreated(group);
    } catch (error) {
      setIssue(inboxError(error));
    } finally { setBusy(false); }
  }

  return <>
    <button type="button" className={`moku-button ${styles.newGroup}`} onClick={() => dialog.current?.showModal()}>
      <Plus size={14} aria-hidden="true" /> Group
    </button>
    <dialog ref={dialog} className={styles.groupDialog} aria-labelledby="new-group-title" onCancel={(event) => {
      if (busy) event.preventDefault();
    }}>
      <div className={styles.groupDialogHead}><h2 id="new-group-title">New group</h2>
        <button type="button" className="moku-icon-button" aria-label="Close" disabled={busy} onClick={() => dialog.current?.close()}><X size={19} /></button></div>
      <form className="moku-form" onSubmit={submit}>
        <label>Group name<input className="moku-input" maxLength={64} value={title} required disabled={busy}
          onChange={(event) => { setTitle(event.currentTarget.value); nextRequest.current = null; }} /></label>
        {people.length < 7 && !busy && <PeoplePicker exclude={people.map(({ id }) => id)} onPick={(person) => {
          nextRequest.current = null;
          setPeople((current) => [...current, person]);
        }} />}
        {!!people.length && <ul className={styles.pickedPeople} aria-label="Selected people">{people.map((person) => <li key={person.id}>
          <button type="button" disabled={busy} aria-label={`Remove ${person.displayName}`} onClick={() => {
            nextRequest.current = null;
            setPeople((current) => current.filter(({ id }) => id !== person.id));
          }}>{person.displayName} <X size={13} aria-hidden="true" /></button>
        </li>)}</ul>}
        <p className={styles.subtle}>Invite 2–7 people you follow back or already message.</p>
        {issue && <p className="moku-error" role="alert">{issue}</p>}
        <button className="moku-button moku-button--primary" type="submit" disabled={busy || people.length < 2 || !title.trim()}>
          {busy ? 'Sending…' : 'Send invitations'}
        </button>
      </form>
    </dialog>
  </>;
}

type VerifiedPeer = { person: DmMember; identity: DmPublicIdentity; code: string; verified: boolean };
type OpenGroupMessage = DmGroupMessage & { text: string | null; unverified: boolean };

async function openGroupMessage(message: DmGroupMessage, device: DmDeviceIdentity, verified: Map<string, DmPublicIdentity>): Promise<OpenGroupMessage> {
  const peer = message.senderId === device.userId ? device : message.sender.identity;
  if (!peer) return { ...message, text: null, unverified: true };
  const pin = verified.get(peer.userId);
  const known = message.senderId === device.userId || (pin?.keyId === peer.keyId && pin.publicKey === peer.publicKey);
  if (!known) return { ...message, text: null, unverified: true };
  try {
    return { ...message, text: await decryptMessage(message, device, peer), unverified: false };
  } catch { return { ...message, text: null, unverified: false }; }
}

export function GroupChat({ group, device, refresh, close, onChange, mediaEnabled, initialText, onRead }: {
  group: DmGroup; device: DmDeviceIdentity; refresh: number; close: () => void;
  onChange: () => Promise<void>; mediaEnabled: boolean; initialText?: string; onRead: (id: string) => void;
}) {
  const [groupError, setGroupError] = useState('');
  const [acting, setActing] = useState(false);
  const [trusted, setTrusted] = useState<VerifiedPeer[]>();
  const [checking, setChecking] = useState<string>();
  const [raw, setRaw] = useState<DmGroupMessage[]>([]);
  const [messages, setMessages] = useState<OpenGroupMessage[]>([]);
  const [older, setOlder] = useState(false);
  const [loading, setLoading] = useState(true);
  const [moreBusy, setMoreBusy] = useState(false);
  const [text, setText] = useState(initialText ?? '');
  const [file, setFile] = useState<File>();
  const [sending, setSending] = useState(false);
  const [outbox, setOutbox] = useState<{ clientId: string; copies: DmEnvelope[]; revision: number }>();
  const scroll = useRef<HTMLDivElement>(null);
  const atBottom = useRef(true);
  const lastAck = useRef(0);
  const latest = useRef<number>(undefined);

  useEffect(() => {
    if (group.state !== 'active') return;
    let live = true;
    const people = group.members.filter((person) => person.state === 'active' && person.id !== device.userId);
    void Promise.all(people.map(async (person) => {
      const identity = person.identity;
      if (!identity) return null;
      const [code, pin] = await Promise.all([safetyCode(device, identity), loadSafetyPin(device.userId, person.id)]);
      return { person, identity, code, verified: code === pin };
    })).then((items) => { if (live) setTrusted(items.filter((item) => item !== null)); })
      .catch((error) => { if (live) setGroupError(inboxError(error)); });
    return () => { live = false; };
  }, [device, group.members, group.state]);

  const merge = useCallback((items: DmGroupMessage[]) => {
    setRaw((previous) => {
      const ordered = new Map(previous.map((message) => [message.seq, message]));
      items.forEach((message) => ordered.set(message.seq, message));
      return [...ordered.values()].sort((a, b) => a.seq - b.seq);
    });
  }, []);

  const reload = useCallback(async () => {
    if (group.state !== 'active') return;
    try {
      let after = latest.current;
      let hasMore: boolean;
      do {
        const page = await groupApi.messages(group.id, after === undefined ? undefined : { after });
        merge(page.messages);
        const end = page.messages.at(-1)?.seq ?? after ?? 0;
        latest.current = Math.max(latest.current ?? 0, end);
        if (after === undefined) setOlder(page.hasMore);
        hasMore = after !== undefined && page.hasMore && end > after;
        after = end;
      } while (hasMore);
    } catch (error) { setGroupError(inboxError(error)); }
    finally { setLoading(false); }
  }, [group.id, group.state, merge]);

  useEffect(() => { void reload(); }, [reload, refresh]);

  useEffect(() => {
    if (!trusted) return;
    let live = true;
    const pins = new Map(trusted.filter((person) => person.verified).map((person) => [person.person.id, person.identity]));
    void Promise.all(raw.map((message) => openGroupMessage(message, device, pins))).then((items) => {
      if (live) setMessages(items);
    });
    return () => { live = false; };
  }, [device, raw, trusted]);

  useEffect(() => {
    if (atBottom.current && scroll.current) scroll.current.scrollTop = scroll.current.scrollHeight;
    const seq = messages.at(-1)?.seq;
    if (seq && seq > lastAck.current && !document.hidden) {
      lastAck.current = seq;
      void groupApi.acknowledge(group.id, seq).then(() => onRead(group.id)).catch(() => { if (lastAck.current === seq) lastAck.current = 0; });
    }
  }, [group.id, messages, onRead]);

  const actingOwner = group.ownerId === device.userId;
  const activeOthers = group.members.filter((person) => person.state === 'active' && person.id !== device.userId);
  const peers = trusted?.filter((person) => activeOthers.some((member) => member.id === person.person.id
    && member.identity?.keyId === person.identity.keyId && member.identity.publicKey === person.identity.publicKey)) ?? [];
  const ready = activeOthers.length > 0 && peers.length === activeOthers.length && peers.every((person) => person.verified);

  async function manage(kind: Parameters<typeof groupApi.manage>[1], person?: string) {
    if (acting) return;
    setActing(true);
    setGroupError('');
    try {
      await groupApi.manage(group.id, kind, person);
      if (kind === 'decline' || kind === 'leave') close();
      await onChange();
    } catch (error) { setGroupError(inboxError(error)); }
    finally { setActing(false); }
  }

  async function post(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!ready || sending || (!text.trim() && !file)) return;
    setSending(true);
    setGroupError('');
    try {
      let batch = outbox;
      if (!batch) {
        const clientId = crypto.randomUUID();
        const media = file && mediaEnabled ? await encryptFile(file, { threadId: group.id, senderId: device.userId, id: clientId }) : null;
        const content = encodeContent({ text, attachment: media?.attachment });
        const copies = await Promise.all([device, ...peers.map((person) => person.identity)]
          .map((peer) => encryptMessage(content, group.id, device, peer, clientId)));
        if (media) await uploadEncryptedFile(clientId, group.id, media.ciphertext, true);
        batch = { clientId, copies, revision: group.revision };
        setOutbox(batch);
      }
      await groupApi.send(group.id, batch.revision, batch.clientId, batch.copies);
      setText('');
      setFile(undefined);
      setOutbox(undefined);
      atBottom.current = true;
      await reload();
    } catch (error) {
      setGroupError(inboxError(error));
      void onChange();
    } finally { setSending(false); }
  }

  async function earlier() {
    if (!raw[0] || moreBusy) return;
    setMoreBusy(true);
    atBottom.current = false;
    const node = scroll.current;
    const previousHeight = node?.scrollHeight ?? 0;
    try {
      const result = await groupApi.messages(group.id, { before: raw[0].seq });
      merge(result.messages);
      setOlder(result.hasMore);
      requestAnimationFrame(() => { if (node) node.scrollTop += node.scrollHeight - previousHeight; });
    } catch (error) { setGroupError(inboxError(error)); }
    finally { setMoreBusy(false); }
  }

  return <section className={styles.conversation} aria-label={`Group ${group.name}`}>
    <header className={styles.conversationHead}>
      <button type="button" className={styles.back} onClick={close} aria-label="Back to conversations"><ChevronLeft aria-hidden="true" size={22} /></button>
      <span className={styles.groupAvatar}><UsersRound size={18} aria-hidden="true" /></span>
      <div className={styles.conversationTitle}><h2>{group.name}</h2><p>{group.state === 'invited' ? 'Group invitation' : `${activeOthers.length + 1} members`}</p></div>
      {group.state === 'active' && <details className={styles.conversationMenu}>
        <summary aria-label="Group options">···</summary>
        <div><button type="button" onClick={() => { if (window.confirm('Leave this group?')) void manage('leave'); }}>Leave group</button></div>
      </details>}
    </header>
    {groupError && <p role="alert" className="moku-error">{groupError}</p>}
    {group.state === 'invited' ? <div className={styles.safety}>
      <h3>Join this group?</h3>
      <p>Group messages become available after you join.</p>
      <div className="moku-inline-actions">
        <button type="button" className="moku-button moku-button--primary" disabled={acting} onClick={() => void manage('accept')}>Join group</button>
        <button type="button" className="moku-button" disabled={acting} onClick={() => void manage('decline')}>Decline</button>
      </div>
    </div> : <>
      <details className={styles.groupMembers}>
        <summary>Members</summary>
        <ul className={styles.searchResults}>{group.members.map((person) => <li className={styles.searchResult} key={person.id}>
          <PersonAvatar person={person} size="sm" />
          <span><strong>{person.displayName}</strong><small>{person.state === 'invited' ? 'Invitation pending' : person.id === group.ownerId ? 'Group owner' : 'Member'}</small></span>
          {actingOwner && person.id !== device.userId && <button type="button" className="moku-button" disabled={acting} onClick={() => {
            if (window.confirm(`Remove ${person.displayName} from the group?`)) void manage('remove', person.id);
          }}>Remove</button>}
        </li>)}</ul>
        {actingOwner && group.members.length < 8 && <PeoplePicker exclude={group.members.map(({ id }) => id)} onPick={(person) => void manage('invite', person.id)} />}
      </details>
      {!ready && <div className={styles.safety}>
        <h3>{activeOthers.length ? 'Verify group members' : 'Waiting for someone to join'}</h3>
        {activeOthers.length > 0 && <p>Compare safety codes with each member before sending.</p>}
        <div className="moku-inline-actions">{peers.filter((person) => !person.verified).map(({ person }) =>
          <button type="button" key={person.id} className="moku-button" onClick={() => setChecking(person.id)}>Verify {person.displayName}</button>
        )}</div>
        {peers.filter(({ person }) => person.id === checking).map(({ person, code }) => <Fragment key={person.id}>
          <output className={styles.code}>{code}</output>
          <button type="button" className="moku-button moku-button--primary" onClick={async () => {
            try {
              await saveSafetyPin(device.userId, person.id, code);
              setTrusted((current) => current?.map((candidate) => candidate.person.id === person.id ? { ...candidate, verified: true } : candidate));
              setChecking(undefined);
            } catch (error) { setGroupError(inboxError(error)); }
          }}>The codes match</button>
        </Fragment>)}
      </div>}
      <div ref={scroll} className={styles.messages} onScroll={(event) => {
        const node = event.currentTarget;
        atBottom.current = node.scrollHeight - node.clientHeight - node.scrollTop < 40;
      }}>
        {older && <button type="button" className={`moku-button ${styles.older}`} disabled={moreBusy} onClick={() => void earlier()}>
          {moreBusy ? 'Loading…' : 'Load earlier messages'}</button>}
        {loading && <p className={styles.notice} role="status">Loading messages…</p>}
        {!loading && ready && !messages.length && <p className={styles.notice}>Start the conversation.</p>}
        <ol className={styles.messageList} aria-label="Group messages">
          {messages.map((message) => {
            const part = contentOf(message.text);
            if (!('text' in part)) return null;
            const mine = message.senderId === device.userId;
            return <li key={message.seq} className={mine ? styles.mine : styles.theirs}>
              {!mine && <small>{message.sender.displayName}</small>}
              {part.text && <p>{message.unverified ? 'Verify this member to read their message.'
                : /^\/(?:posts\/|library\?table=)[a-f0-9-]{36}$/.test(part.text) ? <Link href={part.text}>{part.text.startsWith('/posts') ? 'Open shared post' : 'Open study table'}</Link> : part.text}</p>}
              {part.attachment && <MessageAttachment file={part.attachment} threadId={group.id} senderId={message.senderId} clientId={message.clientId} />}
              <time dateTime={message.createdAt}>{new Date(message.createdAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</time>
            </li>;
          })}
        </ol>
      </div>
      {ready && <form className={styles.composer} onSubmit={post}>
        {mediaEnabled && <AttachmentPicker file={file} disabled={sending || !!outbox} onSelect={setFile} onError={setGroupError} />}
        <label htmlFor="group-message" className={styles.visuallyHidden}>Group message</label>
        <textarea id="group-message" className="moku-input" rows={2} maxLength={1800} value={text} placeholder="Write a message"
          onChange={(event) => setText(event.currentTarget.value)} disabled={sending || !!outbox} />
        <button className="moku-button moku-button--primary" type="submit" disabled={sending || (!text.trim() && !file)}>
          <Send size={15} aria-hidden="true" /> {outbox && !sending ? 'Retry' : 'Send'}
        </button>
        {outbox && !sending && <button className="moku-subtle-link" type="button" onClick={() => setOutbox(undefined)}>Edit draft</button>}
      </form>}
    </>}
  </section>;
}

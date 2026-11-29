'use client';

import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { ChevronLeft, CornerUpLeft, Ellipsis, Heart, LockKeyhole, Send } from 'lucide-react';
import { inboxApi, inboxError, uploadEncryptedFile } from '@/lib/moku/dm/client';
import { contentOf, encodeContent } from '@/lib/moku/dm/content';
import { decryptMessage, encryptMessage, safetyCode } from '@/lib/moku/dm/crypto';
import { discardEnvelope, loadOutbox, loadSafetyPin, retainEnvelope, saveSafetyPin } from '@/lib/moku/dm/device';
import { encryptFile } from '@/lib/moku/dm/file-crypto';
import { json, request } from '@/components/moku/client';
import { PersonAvatar } from '@/components/moku/person-avatar';
import type { DmDeviceIdentity, DmEnvelope, DmMessage, DmPublicIdentity, DmThread } from '@/lib/moku/dm/types';
import { AttachmentPicker, MessageAttachment } from './attachment';
import styles from './inbox.module.css';

type DecryptedMessage = DmMessage & { text: string | null };

function timeLabel(timestamp: string) {
  return new Date(timestamp).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

export function Conversation({ thread, device, refresh, delivered, close, onThreadChange, typing, initialText, mediaEnabled, onVerified }: {
  thread: DmThread;
  device: DmDeviceIdentity;
  refresh: number;
  delivered?: DmMessage;
  close: () => void;
  onThreadChange: () => Promise<void>;
  typing?: boolean;
  initialText?: string;
  mediaEnabled: boolean;
  onVerified: () => void;
}) {
  const peerUserId = thread.peer.identity?.userId;
  const peerKeyId = thread.peer.identity?.keyId;
  const peerPublicKey = thread.peer.identity?.publicKey;
  const peer = useMemo(() => peerUserId && peerKeyId && peerPublicKey
    ? { userId: peerUserId, keyId: peerKeyId, publicKey: peerPublicKey } : null, [peerUserId, peerKeyId, peerPublicKey]);
  const [trust, setTrust] = useState<{ code: string; verified: boolean; changed: boolean } | null>(null);
  const [issue, setIssue] = useState('');
  const [showCode, setShowCode] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [acting, setActing] = useState(false);
  const menu = useRef<HTMLDetailsElement>(null);

  useEffect(() => {
    if (!peer) return;
    let active = true;
    Promise.all([safetyCode(device, peer), loadSafetyPin(device.userId, peer.userId)]).then(([code, pin]) => {
      if (active) setTrust({ code, verified: pin === code, changed: Boolean(pin && pin !== code) });
    }).catch((error) => { if (active) setIssue(inboxError(error)); });
    return () => { active = false; };
  }, [device, peer]);

  async function verify() {
    if (!trust || !peer || verifying) return;
    setVerifying(true);
    setIssue('');
    try {
      await saveSafetyPin(device.userId, peer.userId, trust.code);
      setTrust({ ...trust, verified: true, changed: false });
      setShowCode(false);
      onVerified();
    } catch (error) {
      setIssue(inboxError(error));
    } finally {
      setVerifying(false);
    }
  }

  async function change(kind: 'respond' | 'mute' | 'receipts' | 'block' | 'report', value = true, reason = '') {
    if (acting) return;
    setActing(true);
    setIssue('');
    if (menu.current) menu.current.open = false;
    try {
      if (kind === 'block' || kind === 'report') {
        await request(`/api/connections/${thread.peer.id}`, json('PATCH', kind === 'block' ? { action: kind, value } : { action: kind, reason }));
        if (kind === 'block') close();
      } else await inboxApi.update(thread.id, kind, value);
      await onThreadChange();
    } catch (error) { setIssue(inboxError(error)); }
    finally { setActing(false); }
  }

  const incoming = thread.requestStatus === 'pending' && thread.requestedBy !== device.userId;
  const intro = thread.requestStatus === 'pending' && !incoming;
  const canSend = thread.requestStatus === 'accepted' || !thread.requestStatus || (intro && !thread.lastMessageAt);

  return (
    <section className={styles.conversation} aria-label={`Conversation with ${thread.peer.displayName}`}>
      <header className={styles.conversationHead}>
        <button type="button" className={styles.back} onClick={close} aria-label="Back to conversations"><ChevronLeft aria-hidden size={22} /></button>
        <PersonAvatar person={thread.peer} size="sm" />
        <div className={styles.conversationTitle}>
          <h2><Link href={`/u/${thread.peer.username}`}>{thread.peer.displayName}</Link></h2>
          <p>@{thread.peer.username}</p>
        </div>
        {trust?.verified && <button type="button" className={styles.verified} aria-expanded={showCode} aria-label="Verified"
          title="Verified safety code" onClick={() => setShowCode(!showCode)}><LockKeyhole size={16} aria-hidden="true" /></button>}
        <details className={styles.conversationMenu} ref={menu} onKeyDown={(event) => {
          if (event.key === 'Escape') { event.currentTarget.open = false; event.currentTarget.querySelector('summary')?.focus(); }
        }}>
          <summary aria-label="Conversation settings"><Ellipsis size={21} aria-hidden="true" /></summary>
          <div>
            <button type="button" disabled={acting} onClick={() => void change('mute', !thread.muted)}>{thread.muted ? 'Unmute' : 'Mute'}</button>
            <button type="button" aria-pressed={!!thread.shareReceipts} disabled={acting} onClick={() => void change('receipts', !thread.shareReceipts)}>Share read receipts</button>
            <button type="button" disabled={acting} onClick={() => { if (window.confirm(`Block ${thread.peer.displayName}?`)) void change('block'); }}>Block</button>
            <button type="button" disabled={acting} onClick={() => { const why = window.prompt('Why are you reporting this member?'); if (why?.trim()) void change('report', true, why); }}>Report</button>
          </div>
        </details>
      </header>
      {issue && <p role="alert" className="moku-error">{issue}</p>}
      {trust?.verified && (incoming || intro || thread.requestStatus === 'declined') && <div className={styles.requestNotice}>
        <p>{incoming ? 'Message request' : intro ? thread.lastMessageAt ? 'Waiting for them to accept.' : 'Send a note to introduce yourself.' : 'This request was declined.'}</p>
        {incoming && <div className="moku-inline-actions"><button className="moku-button moku-button--primary" type="button" disabled={acting} onClick={() => void change('respond')}>Accept request</button>
          <button className="moku-button" type="button" disabled={acting} onClick={() => void change('respond', false)}>Decline</button></div>}
      </div>}
      {!peer ? <p className={styles.notice}>This member needs to set up Inbox before you can exchange messages.</p>
        : !trust ? <p className={styles.notice} role="status">Checking safety code…</p>
        : (!trust.verified || showCode) && (
          <div className={styles.safety}>
            <h3>{trust.changed ? 'Safety code changed' : trust.verified ? 'Safety code' : `Verify ${thread.peer.displayName}`}</h3>
            <p>{trust.verified ? 'You verified this code on this browser.'
              : 'Check this code together in person or on a trusted call.'}</p>
            <output className={styles.code}>{trust.code}</output>
            {!trust.verified && <button type="button" className="moku-button moku-button--primary" disabled={verifying}
              onClick={() => void verify()}>The codes match</button>}
          </div>
        )}
      {peer && trust?.verified && <MessagePane thread={thread} device={device} peer={peer} refresh={refresh} delivered={delivered} typing={typing}
        initialText={initialText} canSend={canSend} allowAttachments={mediaEnabled && !intro && !incoming} />}
    </section>
  );
}

function MessagePane({ thread, device, peer, refresh, delivered, typing, initialText, canSend, allowAttachments }: {
  thread: DmThread;
  device: DmDeviceIdentity;
  peer: DmPublicIdentity;
  refresh: number;
  delivered?: DmMessage;
  typing?: boolean;
  initialText?: string;
  canSend: boolean;
  allowAttachments: boolean;
}) {
  const threadId = thread.id;
  const [messages, setMessages] = useState<DecryptedMessage[]>([]);
  const [pending, setPending] = useState<DmEnvelope[]>([]);
  const [draft, setDraft] = useState(initialText ?? '');
  const [file, setFile] = useState<File>();
  const [reply, setReply] = useState<DecryptedMessage>();
  const [issue, setIssue] = useState('');
  const [loadIssue, setLoadIssue] = useState('');
  const [loading, setLoading] = useState(true);
  const [older, setOlder] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [sending, setSending] = useState(false);
  const cursor = useRef<number | null>(null);
  const syncing = useRef(false);
  const resync = useRef(false);
  const scroll = useRef<HTMLDivElement>(null);
  const composer = useRef<HTMLTextAreaElement>(null);
  const atBottom = useRef(true);
  const lastTyping = useRef(0);
  const lastAcknowledged = useRef(0);

  const put = useCallback((opened: DecryptedMessage[]) => {
    setMessages((current) => {
      const merged = new Map(current.map((message) => [message.seq, message]));
      opened.forEach((message) => merged.set(message.seq, message));
      return Array.from(merged.values()).sort((left, right) => left.seq - right.seq);
    });
    const acknowledged = opened.filter((message) => message.senderId === device.userId && message.text !== null);
    const ids = new Set(acknowledged.map((message) => message.clientId));
    setPending((current) => current.filter((envelope) => !ids.has(envelope.clientId)));
    void Promise.allSettled(acknowledged.map(discardEnvelope));
  }, [device.userId]);

  const merge = useCallback(async (page: DmMessage[]) => {
    const opened = await Promise.all(page.map(async (message) => ({
      ...message,
      text: await decryptMessage(message, device, peer).catch(() => null),
    })));
    put(opened);
  }, [device, peer, put]);

  const sync = useCallback(async () => {
    if (syncing.current) {
      resync.current = true;
      return;
    }
    syncing.current = true;
    try {
      do {
        resync.current = false;
        const initial = cursor.current === null;
        let page = await inboxApi.messages(threadId, cursor.current === null ? undefined : { after: cursor.current });
        await merge(page.messages);
        cursor.current = page.messages.at(-1)?.seq ?? cursor.current ?? 0;
        if (initial) setOlder(page.hasMore);
        while (!initial && page.hasMore) {
          page = await inboxApi.messages(threadId, { after: cursor.current });
          await merge(page.messages);
          cursor.current = page.messages.at(-1)?.seq ?? cursor.current;
        }
        setLoadIssue('');
      } while (resync.current);
    } catch (error) {
      setLoadIssue(inboxError(error));
    } finally {
      syncing.current = false;
      setLoading(false);
    }
  }, [merge, threadId]);

  useEffect(() => { void sync(); }, [refresh, sync]);

  useEffect(() => {
    if (!delivered || delivered.threadId !== threadId || (cursor.current !== null && delivered.seq <= cursor.current)) return;
    if (syncing.current || cursor.current === null || delivered.seq !== cursor.current + 1) {
      void sync();
      return;
    }
    syncing.current = true;
    void decryptMessage(delivered, device, peer).then((text) => {
      put([{ ...delivered, text }]);
      cursor.current = delivered.seq;
    }).catch(() => {
      resync.current = true;
    }).finally(() => {
      syncing.current = false;
      if (resync.current) void sync();
    });
  }, [delivered, device, peer, put, sync, threadId]);

  useEffect(() => {
    let active = true;
    loadOutbox(device.userId, threadId).then((items) => { if (active) setPending(items); })
      .catch((error) => { if (active) setIssue(inboxError(error)); });
    return () => { active = false; };
  }, [device.userId, threadId]);

  useEffect(() => {
    if (atBottom.current && scroll.current) scroll.current.scrollTop = scroll.current.scrollHeight;
  }, [messages]);

  useEffect(() => {
    const seq = messages.filter((message) => message.recipientId === device.userId).at(-1)?.seq;
    if (!seq || seq <= lastAcknowledged.current) return;
    let sent = false;
    function acknowledge() {
      if (sent || document.visibilityState !== 'visible' || !seq) return;
      sent = true;
      void inboxApi.update(threadId, 'ack', true, seq).then(() => { lastAcknowledged.current = seq; }).catch(() => { sent = false; });
    }
    acknowledge();
    document.addEventListener('visibilitychange', acknowledge);
    return () => document.removeEventListener('visibilitychange', acknowledge);
  }, [device.userId, messages, threadId]);

  async function fetchOlder() {
    const first = messages[0];
    if (!first || loadingOlder) return;
    setLoadingOlder(true);
    setLoadIssue('');
    atBottom.current = false;
    const node = scroll.current;
    const previousHeight = node?.scrollHeight ?? 0;
    try {
      const page = await inboxApi.messages(threadId, { before: first.seq });
      await merge(page.messages);
      setOlder(page.hasMore);
      requestAnimationFrame(() => {
        if (node) node.scrollTop += node.scrollHeight - previousHeight;
      });
    } catch (error) {
      setLoadIssue(inboxError(error));
    } finally {
      setLoadingOlder(false);
    }
  }

  async function deliver(envelope: DmEnvelope) {
    const { message } = await inboxApi.send(envelope);
    atBottom.current = true;
    await merge([message]);
    void sync();
  }

  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canSend || (!draft.trim() && !(file && allowAttachments))) return;
    await sendContent({ text: draft, reply: reply?.clientId }, true, allowAttachments ? file : undefined);
  }

  async function sendContent(content: Parameters<typeof encodeContent>[0], clearDraft = false, attached?: File) {
    if (sending || !canSend) return;
    setSending(true);
    setIssue('');
    try {
      const clientId = crypto.randomUUID();
      let media;
      if (attached && 'text' in content) {
        media = await encryptFile(attached, { threadId, senderId: device.userId, id: clientId });
        content = { ...content, attachment: media.attachment };
      }
      const envelope = await encryptMessage(encodeContent(content), threadId, device, peer, clientId);
      if (media) await uploadEncryptedFile(clientId, threadId, media.ciphertext);
      await retainEnvelope(envelope);
      setPending((current) => [...current, envelope]);
      if (clearDraft) { setDraft(''); setReply(undefined); setFile(undefined); }
      await deliver(envelope);
    } catch (error) {
      setIssue(inboxError(error));
    } finally {
      setSending(false);
    }
  }

  const contents = messages.map((message) => ({ ...message, payload: contentOf(message.text) }));
  const reactions = new Map<string, Set<string>>();
  for (const message of contents) {
    if (!('reaction' in message.payload)) continue;
    const authors = reactions.get(message.payload.reaction) ?? new Set<string>();
    if (message.payload.value) authors.add(message.senderId);
    else authors.delete(message.senderId);
    reactions.set(message.payload.reaction, authors);
  }
  const textMessages = contents.filter((message) => 'text' in message.payload);
  const lastSent = textMessages.findLast((message) => message.senderId === device.userId);

  async function retry(envelope: DmEnvelope) {
    if (sending) return;
    setSending(true);
    setIssue('');
    try {
      await deliver(envelope);
    } catch (error) {
      setIssue(inboxError(error));
    } finally {
      setSending(false);
    }
  }

  async function remove(envelope: DmEnvelope) {
    try {
      await discardEnvelope(envelope);
      setPending((current) => current.filter((item) => item.clientId !== envelope.clientId));
    } catch (error) {
      setIssue(inboxError(error));
    }
  }

  return (
    <>
      {loadIssue && <div className={styles.loadIssue} role="alert"><span>{loadIssue}</span>
        <button type="button" className="moku-button" onClick={() => void sync()}>Retry</button></div>}
      <div ref={scroll} className={styles.messages} onScroll={(event) => {
        const node = event.currentTarget;
        atBottom.current = node.scrollHeight - node.clientHeight - node.scrollTop < 40;
      }}>
        {older && <button type="button" className={`moku-button ${styles.older}`} disabled={loadingOlder}
          onClick={() => void fetchOlder()}>{loadingOlder ? 'Loading…' : 'Load earlier messages'}</button>}
        {loading ? <p className={styles.notice} role="status">Loading messages…</p>
          : !messages.length && !loadIssue && <p className={styles.notice}>Send the first encrypted message.</p>}
        <ol className={styles.messageList} aria-label="Messages">
          {textMessages.map((message, index) => {
            const body = 'text' in message.payload ? message.payload : { text: '' };
            const quoted = body.reply && textMessages.find((item) => item.clientId === body.reply);
            const mine = message.senderId === device.userId;
            const day = new Date(message.createdAt).toLocaleDateString();
            const previous = textMessages[index - 1];
            const hearted = reactions.get(message.clientId)?.has(device.userId) ?? false;
            return <Fragment key={message.seq}>
              {(!previous || day !== new Date(previous.createdAt).toLocaleDateString()) && <li className={styles.dateSeparator}>{day}</li>}
              <li className={mine ? styles.mine : styles.theirs}>
                {body.reply && <blockquote>{quoted && 'text' in quoted.payload ? quoted.payload.text.slice(0, 100) : 'Earlier message'}</blockquote>}
                {body.text && <p>{/^\/(?:posts\/|library\?table=)[a-f0-9-]{36}$/.test(body.text) ? <Link href={body.text}>{body.text.startsWith('/posts') ? 'Open shared post' : 'Open study table'}</Link> : body.text}</p>}
                {body.attachment && <MessageAttachment file={body.attachment} threadId={threadId} senderId={message.senderId} clientId={message.clientId} />}
                <div className={styles.messageMeta}>
                  <time dateTime={message.createdAt}><span className={styles.visuallyHidden}>{mine ? 'You, ' : 'Received, '}</span>{timeLabel(message.createdAt)}</time>
                  {message.seq === lastSent?.seq && <small>{thread.readSeq && thread.readSeq >= message.seq ? 'Read' : (thread.deliveredSeq ?? 0) >= message.seq ? 'Delivered' : 'Sent'}</small>}
                  {canSend && thread.requestStatus !== 'pending' && <div className={styles.messageActions}>
                    <button type="button" aria-label="Reply to message" title="Reply" onClick={() => { setReply(message); composer.current?.focus(); }}><CornerUpLeft size={15} aria-hidden="true" /></button>
                    <button type="button" aria-label="Heart message" title="Heart" aria-pressed={hearted} disabled={sending} onClick={() => void sendContent({ reaction: message.clientId, value: !hearted })}>
                      <Heart size={15} fill={hearted ? 'currentColor' : 'none'} aria-hidden="true" /> {reactions.get(message.clientId)?.size || ''}
                    </button>
                  </div>}
                </div>
              </li>
            </Fragment>;
          })}
        </ol>
      </div>
      {pending.length > 0 && <ul className={styles.outbox} aria-label="Messages waiting to send">
        {pending.map((envelope) => <li key={envelope.clientId}>
          <span>{sending ? 'Sending encrypted message…' : 'Encrypted message waiting to send'}</span>
          <button type="button" disabled={sending} onClick={() => void retry(envelope)}>Retry</button>
          <button type="button" disabled={sending} onClick={() => void remove(envelope)}>Remove from queue</button>
        </li>)}
      </ul>}
      {issue && <p className="moku-error" role="alert">{issue}</p>}
      {typing && <p className={styles.subtle} role="status">Typing…</p>}
      {reply && <div className={styles.replyPreview}>Replying to <span>{reply.text?.slice(0, 80)}</span> <button type="button" className="moku-subtle-link" onClick={() => setReply(undefined)}>Cancel</button></div>}
      {canSend && <form className={styles.composer} onSubmit={send}>
        <label className={styles.visuallyHidden} htmlFor="encrypted-message">Encrypted message</label>
        {allowAttachments && <AttachmentPicker file={file} disabled={sending} onSelect={setFile} onError={setIssue} />}
        <textarea ref={composer} id="encrypted-message" className="moku-input" rows={2} maxLength={2000}
          placeholder="Write a message" value={draft} onChange={(event) => {
            setDraft(event.currentTarget.value);
            if (thread.requestStatus !== 'pending' && event.currentTarget.value.trim() && Date.now() - lastTyping.current > 5500) {
              lastTyping.current = Date.now();
              void inboxApi.update(threadId, 'typing').catch(() => {});
            }
          }} />
        <button type="submit" className="moku-button moku-button--primary" disabled={(!draft.trim() && !file) || sending}>
          <Send size={15} aria-hidden /> <span>Send</span>
        </button>
      </form>}
    </>
  );
}

'use client';

import { useRef, useState, type FormEvent } from 'react';
import { KeyRound, LockKeyhole } from 'lucide-react';
import { InboxError, inboxApi, inboxError } from '@/lib/moku/dm/client';
import { createIdentity, generateRecoveryPhrase, recoverIdentity } from '@/lib/moku/dm/crypto';
import { saveDeviceIdentity } from '@/lib/moku/dm/device';
import type { DmDeviceIdentity, DmIdentity } from '@/lib/moku/dm/types';
import styles from './inbox.module.css';

export function IdentityGate({ accountId, identity, onReady, onReload }: {
  accountId: string;
  identity: DmIdentity | null;
  onReady: (device: DmDeviceIdentity) => void;
  onReload: () => void;
}) {
  const [phrase, setPhrase] = useState('');
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const [issue, setIssue] = useState('');
  const [copied, setCopied] = useState(false);
  const [showPhrase, setShowPhrase] = useState(false);
  const prepared = useRef<Awaited<ReturnType<typeof createIdentity>>>(null);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !phrase || (!identity && !saved)) return;
    setIssue('');
    setBusy(true);
    try {
      let device: DmDeviceIdentity;
      if (identity) {
        device = await recoverIdentity(identity, accountId, phrase);
      } else {
        prepared.current ??= await createIdentity(accountId, phrase);
        const setup = await inboxApi.setup(prepared.current.identity);
        device = prepared.current.device;
        if (setup.identity.keyId !== device.keyId || setup.identity.publicKey !== device.publicKey) {
          throw new Error('The registered identity changed. Reload Inbox to restore it.');
        }
      }
      await saveDeviceIdentity(device);
      prepared.current = null;
      setPhrase('');
      onReady(device);
    } catch (error) {
      if (error instanceof InboxError && error.status === 409) onReload();
      else setIssue(inboxError(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className={`moku-panel ${styles.gate}`} aria-labelledby="dm-gate-title">
      <span className={styles.gateIcon}>{identity ? <KeyRound aria-hidden /> : <LockKeyhole aria-hidden />}</span>
      <h2 id="dm-gate-title">{identity ? 'Unlock your Inbox' : 'Set up encrypted messages'}</h2>
      <p>{identity
        ? 'Enter your recovery phrase to restore this account’s identity and messages on this browser.'
        : 'Save a recovery phrase once to open your messages on a new device.'}</p>
      {!identity && !phrase ? (
        <button type="button" className="moku-button moku-button--primary" onClick={() => {
          if (!globalThis.crypto?.subtle || !globalThis.indexedDB) {
            setIssue('Encrypted Inbox requires HTTPS and a browser with Web Crypto and IndexedDB.');
            return;
          }
          setIssue('');
          setPhrase(generateRecoveryPhrase());
        }}>Create recovery phrase</button>
      ) : (
        <form className={styles.gateForm} onSubmit={submit}>
          {identity ? (
            <div className={styles.field}>
              <label htmlFor="moku-recovery">Recovery phrase</label>
              <input id="moku-recovery" className="moku-input" value={phrase} onChange={(event) => setPhrase(event.target.value)}
                placeholder="Paste or enter your recovery phrase" type={showPhrase ? "text" : "password"} autoComplete="off"
                autoCapitalize="none" spellCheck={false} required disabled={busy} />
              <button className="moku-subtle-link" type="button" aria-pressed={showPhrase} onClick={() => setShowPhrase(!showPhrase)}>
                {showPhrase ? "Hide phrase" : "Show phrase"}
              </button>
            </div>
          ) : (
            <>
              <span className={styles.gateLabel}>Your recovery phrase</span>
              <output className={styles.code}>{phrase}</output>
              <button className="moku-button" type="button" onClick={async () => {
                try { await navigator.clipboard.writeText(phrase); setCopied(true); }
                catch { setIssue('Select the phrase to copy it manually.'); }
              }}>{copied ? 'Copied' : 'Copy recovery phrase'}</button>
              <p className={styles.subtle}>Keep it somewhere only you can access. Your account password cannot restore these messages.</p>
              <label className={styles.check}><input type="checkbox" checked={saved} onChange={(event) => setSaved(event.target.checked)} disabled={busy} /> I have saved my recovery phrase</label>
            </>
          )}
          <button className="moku-button moku-button--primary" disabled={busy || (!identity && !saved)}>
            {busy ? 'Working…' : identity ? 'Unlock Inbox' : 'Enable Inbox'}
          </button>
        </form>
      )}
      {issue && <p className="moku-error" role="alert">{issue}</p>}
    </section>
  );
}

'use client';

import { useEffect, useRef, useState } from 'react';
import { Download, FileText, Image as Photo, Paperclip, X } from 'lucide-react';
import { fetchEncryptedFile, inboxError } from '@/lib/moku/dm/client';
import { dmFileTypes, type DmFile } from '@/lib/moku/dm/content';
import { checkFile, decryptFile } from '@/lib/moku/dm/file-crypto';
import styles from './inbox.module.css';

export function AttachmentPicker({ file, disabled, onSelect, onError }: {
  file?: File; disabled?: boolean; onSelect: (file?: File) => void; onError: (message: string) => void;
}) {
  return <>
    <label className={styles.attachButton} title="Attach a photo or PDF">
      <Paperclip size={18} aria-hidden="true" />
      <input type="file" className={styles.visuallyHidden} accept={dmFileTypes.join(',')}
        aria-label="Attach a photo or PDF" disabled={disabled} onChange={(event) => {
          const picked = event.currentTarget.files?.[0];
          event.currentTarget.value = '';
          if (!picked) return;
          try { checkFile(picked); onError(''); onSelect(picked); }
          catch (error) { onError(inboxError(error)); }
        }} />
    </label>
    {file && <div className={styles.attachedDraft}>
      <FileText size={15} aria-hidden="true" /><span>{file.name}</span>
      <button type="button" disabled={disabled} onClick={() => onSelect()} aria-label="Remove attachment"><X size={15} /></button>
    </div>}
  </>;
}

export function MessageAttachment({ file, threadId, senderId, clientId }: { file: DmFile; threadId: string; senderId: string; clientId: string }) {
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const loading = useRef<AbortController>(null);
  const blobUrl = useRef('');
  useEffect(() => () => {
    loading.current?.abort();
    if (blobUrl.current) URL.revokeObjectURL(blobUrl.current);
  }, []);
  const photo = file.type !== 'application/pdf';

  async function open() {
    if (busy) return;
    const controller = new AbortController();
    loading.current = controller;
    setBusy(true);
    setError('');
    try {
      if (clientId !== file.id) throw new Error('This attachment is unavailable.');
      const body = await fetchEncryptedFile(file.id, controller.signal);
      const blob = await decryptFile(body, file, { threadId, senderId, id: clientId });
      if (controller.signal.aborted) return;
      if (blobUrl.current) URL.revokeObjectURL(blobUrl.current);
      blobUrl.current = URL.createObjectURL(blob);
      setUrl(blobUrl.current);
      if (!photo) {
        const link = document.createElement('a');
        link.href = blobUrl.current;
        link.download = file.name;
        link.click();
      }
    } catch (cause) {
      if (!controller.signal.aborted) setError(inboxError(cause));
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  return <div className={styles.messageFile}>
    {url && photo && <div className={styles.attachedPhoto}>
      {/* eslint-disable-next-line @next/next/no-img-element -- Private, decrypted browser blob. */}
      <img src={url} alt={file.name} loading="lazy" />
    </div>}
    {url ? <a className="moku-subtle-link" href={url} download={file.name}><Download size={14} /> {file.name}</a>
      : <button type="button" className="moku-button" onClick={() => void open()} disabled={busy}>
        {photo ? <Photo size={16} aria-hidden="true" /> : <FileText size={16} aria-hidden="true" />}
        {busy ? 'Opening…' : file.name}
      </button>}
    {error && <small className="moku-error" role="alert">{error}</small>}
  </div>;
}

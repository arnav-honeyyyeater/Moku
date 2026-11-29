import { DM_FILE_MAX, dmFileTypes, type DmFile, type DmFileType } from './content';
import { fromBase64Url, toBase64Url } from './crypto';

const encoder = new TextEncoder();
const extensions: Record<DmFileType, string> = {
  'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'application/pdf': 'pdf',
};
type Scope = { threadId: string; senderId: string; id: string };

function encryption(iv: Uint8Array<ArrayBuffer>, { threadId, senderId, id }: Scope) {
  return { name: 'AES-GCM', iv, additionalData: encoder.encode(JSON.stringify(['Moku DM attachment', 1, threadId, senderId, id])) };
}

function fileMatches(bytes: Uint8Array, type: DmFileType) {
  const ascii = new TextDecoder().decode(bytes.subarray(0, 12));
  switch (type) {
    case 'application/pdf': return ascii.startsWith('%PDF-');
    case 'image/jpeg': return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
    case 'image/png': return [137, 80, 78, 71, 13, 10, 26, 10].every((value, index) => bytes[index] === value);
    case 'image/webp': return ascii.startsWith('RIFF') && ascii.slice(8, 12) === 'WEBP';
  }
}

export function checkFile(file: File): asserts file is File & { type: DmFileType } {
  if (!dmFileTypes.includes(file.type as DmFileType)) throw new Error('Choose a JPG, PNG, WebP or PDF.');
  if (!file.size || file.size > DM_FILE_MAX) throw new Error('Choose a file no larger than 2 MB.');
}

export async function encryptFile(file: File, scope: Scope): Promise<{ ciphertext: ArrayBuffer; attachment: DmFile }> {
  checkFile(file);
  const input = new Uint8Array(await file.arrayBuffer());
  if (!fileMatches(input, file.type)) throw new Error('The contents do not match the file type.');
  const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const raw = new Uint8Array(await crypto.subtle.exportKey('raw', key));
  try {
    const ciphertext = await crypto.subtle.encrypt(encryption(iv, scope), key, input);
    const stem = file.name.replace(/\.[a-z0-9]{1,8}$/i, '').replace(/[\x00-\x1f\x7f\\/]/g, '').trim().slice(0, 78);
    return { ciphertext, attachment: { id: scope.id, type: file.type, name: `${stem || 'Attachment'}.${extensions[file.type]}`, key: toBase64Url(raw), iv: toBase64Url(iv) } };
  } finally {
    raw.fill(0);
    input.fill(0);
  }
}

export async function decryptFile(ciphertext: ArrayBuffer, file: DmFile, scope: Scope) {
  if (file.id !== scope.id || ciphertext.byteLength <= 16 || ciphertext.byteLength > DM_FILE_MAX + 16) throw new Error('Invalid attachment.');
  const raw = fromBase64Url(file.key);
  try {
    const key = await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['decrypt']);
    const plain = await crypto.subtle.decrypt(encryption(fromBase64Url(file.iv), scope), key, ciphertext);
    if (!fileMatches(new Uint8Array(plain), file.type)) throw new Error('The attachment format is invalid.');
    return new Blob([plain], { type: file.type });
  } finally {
    raw.fill(0);
  }
}

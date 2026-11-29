import {
  DM_BACKUP_ITERATIONS,
  DM_MAX_TEXT_BYTES,
  DM_VERSION,
  type DmDeviceIdentity,
  type DmEnvelope,
  type DmIdentity,
  type DmMessageContext,
  type DmPublicIdentity,
} from './types';

const ecdh = { name: 'ECDH', namedCurve: 'P-256' } as const;
const aes = { name: 'AES-GCM', length: 256 } as const;
const utf8 = new TextEncoder();
const recoveryAlphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function toBase64Url(bytes: Uint8Array): string {
  return btoa(Array.from(bytes, (byte) => String.fromCharCode(byte)).join(''))
    .replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
}

export function fromBase64Url(value: string): Uint8Array<ArrayBuffer> {
  if (!/^[A-Za-z0-9_-]+$/.test(value) || value.length % 4 === 1) throw new Error('Invalid encoding');
  const binary = atob(value.replaceAll('-', '+').replaceAll('_', '/'));
  const bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0));
  if (toBase64Url(bytes) !== value) throw new Error('Invalid encoding');
  return bytes;
}

export function generateRecoveryPhrase(): string {
  const entropy = crypto.getRandomValues(new Uint8Array(20));
  let buffer = 0;
  let bits = 0;
  let phrase = '';
  for (const byte of entropy) {
    buffer = (buffer << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      phrase += recoveryAlphabet[(buffer >>> bits) & 31];
    }
  }
  return phrase.match(/.{4}/g)!.join('-');
}

function normalizeRecoveryPhrase(phrase: string): string {
  const normalized = phrase.toUpperCase().replace(/[\s-]/g, '');
  if (!/^[A-Z2-7]{32}$/.test(normalized)) throw new Error('Enter all eight groups from your recovery phrase.');
  return normalized;
}

function canonical(...fields: (string | number)[]) {
  return utf8.encode(JSON.stringify(fields));
}

function identityFields(identity: DmPublicIdentity) {
  return [identity.userId, identity.keyId, identity.publicKey] as const;
}

async function importPublicKey(identity: DmPublicIdentity) {
  return crypto.subtle.importKey('raw', fromBase64Url(identity.publicKey), ecdh, false, []);
}

async function recoveryKey(phrase: string, salt: Uint8Array<ArrayBuffer>) {
  const input = await crypto.subtle.importKey('raw', utf8.encode(normalizeRecoveryPhrase(phrase)), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations: DM_BACKUP_ITERATIONS },
    input, aes, false, ['encrypt', 'decrypt'],
  );
}

function gcm(iv: Uint8Array<ArrayBuffer>, additionalData: Uint8Array<ArrayBuffer>) {
  return { name: 'AES-GCM', iv, additionalData, tagLength: 128 } as const;
}

export async function createIdentity(userId: string, phrase: string): Promise<{
  identity: DmIdentity;
  device: DmDeviceIdentity;
}> {
  const keypair = await crypto.subtle.generateKey(ecdh, true, ['deriveBits']);
  const publicIdentity = {
    userId,
    keyId: crypto.randomUUID(),
    publicKey: toBase64Url(new Uint8Array(await crypto.subtle.exportKey('raw', keypair.publicKey))),
  };
  const privateBytes = new Uint8Array(await crypto.subtle.exportKey('pkcs8', keypair.privateKey));
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  try {
    const wrappingKey = await recoveryKey(phrase, salt);
    const encrypted = await crypto.subtle.encrypt(
      gcm(iv, canonical('Moku identity backup', DM_VERSION, ...identityFields(publicIdentity))),
      wrappingKey, privateBytes,
    );
    const privateKey = await crypto.subtle.importKey('pkcs8', privateBytes, ecdh, false, ['deriveBits']);
    return {
      identity: {
        ...publicIdentity,
        version: DM_VERSION,
        backup: {
          ciphertext: toBase64Url(new Uint8Array(encrypted)),
          iv: toBase64Url(iv),
          salt: toBase64Url(salt),
          iterations: DM_BACKUP_ITERATIONS,
        },
      },
      device: { ...publicIdentity, privateKey },
    };
  } finally {
    privateBytes.fill(0);
  }
}

export async function recoverIdentity(identity: DmIdentity, accountId: string, phrase: string): Promise<DmDeviceIdentity> {
  if (identity.userId !== accountId || identity.version !== DM_VERSION || identity.backup.iterations !== DM_BACKUP_ITERATIONS) {
    throw new Error('This backup does not match your Inbox account.');
  }
  normalizeRecoveryPhrase(phrase);
  let privateBytes: Uint8Array<ArrayBuffer> | undefined;
  try {
    const key = await recoveryKey(phrase, fromBase64Url(identity.backup.salt));
    privateBytes = new Uint8Array(await crypto.subtle.decrypt(
      gcm(fromBase64Url(identity.backup.iv), canonical('Moku identity backup', DM_VERSION, ...identityFields(identity))),
      key, fromBase64Url(identity.backup.ciphertext),
    ));
    // Derive both ways against an ephemeral key to validate the restored private/public pair.
    const privateKey = await crypto.subtle.importKey('pkcs8', privateBytes, ecdh, false, ['deriveBits']);
    const publicKey = await importPublicKey(identity);
    const probe = await crypto.subtle.generateKey(ecdh, false, ['deriveBits']);
    const [left, right] = await Promise.all([
      crypto.subtle.deriveBits({ name: 'ECDH', public: publicKey }, probe.privateKey, 256),
      crypto.subtle.deriveBits({ name: 'ECDH', public: probe.publicKey }, privateKey, 256),
    ]);
    const leftBytes = new Uint8Array(left);
    const rightBytes = new Uint8Array(right);
    const matches = leftBytes.every((byte, index) => byte === rightBytes[index]);
    leftBytes.fill(0);
    rightBytes.fill(0);
    if (!matches) throw new Error('Identity mismatch');
    return { userId: identity.userId, keyId: identity.keyId, publicKey: identity.publicKey, privateKey };
  } catch {
    throw new Error('Could not unlock your Inbox. Check your recovery phrase and try again.');
  } finally {
    privateBytes?.fill(0);
  }
}

export async function safetyCode(first: DmPublicIdentity, second: DmPublicIdentity): Promise<string> {
  const [left, right] = first.userId < second.userId ? [first, second] : [second, first];
  const hash = await crypto.subtle.digest('SHA-256', canonical('Moku safety code', DM_VERSION, ...identityFields(left), ...identityFields(right)));
  return Array.from(new Uint8Array(hash).subarray(0, 16), (byte) => byte.toString(16).padStart(2, '0'))
    .join('').toUpperCase().match(/.{4}/g)!.join(' ');
}

function messageFields(context: DmMessageContext) {
  return [context.version, context.threadId, context.senderId, context.recipientId, context.senderKeyId, context.recipientKeyId] as const;
}

function messageAad(context: DmMessageContext) {
  return canonical('Moku encrypted message', ...messageFields(context), context.clientId);
}

async function messageKey(local: DmDeviceIdentity, peer: DmPublicIdentity, context: DmMessageContext) {
  const sending = context.senderId === local.userId && context.senderKeyId === local.keyId
    && context.recipientId === peer.userId && context.recipientKeyId === peer.keyId;
  const receiving = context.recipientId === local.userId && context.recipientKeyId === local.keyId
    && context.senderId === peer.userId && context.senderKeyId === peer.keyId;
  if (context.version !== DM_VERSION || !(sending || receiving)) throw new Error('Message identity mismatch');
  const publicKey = await importPublicKey(peer);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: publicKey }, local.privateKey, 256));
  try {
    const agreement = await crypto.subtle.importKey('raw', shared, 'HKDF', false, ['deriveKey']);
    const salt = await crypto.subtle.digest('SHA-256', canonical('Moku thread salt', DM_VERSION, context.threadId));
    return await crypto.subtle.deriveKey(
      { name: 'HKDF', hash: 'SHA-256', salt, info: canonical('Moku direction key', ...messageFields(context)) },
      agreement, aes, false, ['encrypt', 'decrypt'],
    );
  } finally {
    shared.fill(0);
  }
}

export async function encryptMessage(text: string, threadId: string, local: DmDeviceIdentity, peer: DmPublicIdentity, clientId: string = crypto.randomUUID()): Promise<DmEnvelope> {
  const encoded = utf8.encode(text);
  if (!text.trim() || encoded.byteLength > DM_MAX_TEXT_BYTES) throw new Error('Enter a message of up to 8 KB.');
  const context = {
    version: DM_VERSION,
    threadId,
    clientId,
    senderId: local.userId,
    recipientId: peer.userId,
    senderKeyId: local.keyId,
    recipientKeyId: peer.keyId,
  } as const;
  const iv = crypto.getRandomValues(new Uint8Array(12));
  try {
    const key = await messageKey(local, peer, context);
    const ciphertext = await crypto.subtle.encrypt(gcm(iv, messageAad(context)), key, encoded);
    return { ...context, iv: toBase64Url(iv), ciphertext: toBase64Url(new Uint8Array(ciphertext)) };
  } finally {
    encoded.fill(0);
  }
}

export async function decryptMessage(envelope: DmEnvelope, local: DmDeviceIdentity, peer: DmPublicIdentity): Promise<string> {
  const key = await messageKey(local, peer, envelope);
  const plaintext = new Uint8Array(await crypto.subtle.decrypt(
    gcm(fromBase64Url(envelope.iv), messageAad(envelope)), key, fromBase64Url(envelope.ciphertext),
  ));
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(plaintext);
  } finally {
    plaintext.fill(0);
  }
}

export const DM_VERSION = 1;
export const DM_BACKUP_ITERATIONS = 600_000;
export const DM_MAX_TEXT_BYTES = 8_000;
export const DM_PAGE_SIZE = 50;

export type DmPublicIdentity = {
  userId: string;
  keyId: string;
  publicKey: string;
};

export type DmBackup = {
  ciphertext: string;
  iv: string;
  salt: string;
  iterations: typeof DM_BACKUP_ITERATIONS;
};

export type DmIdentity = DmPublicIdentity & {
  version: typeof DM_VERSION;
  backup: DmBackup;
};

export type DmMember = {
  id: string;
  username: string;
  displayName: string;
  avatarUrl?: string | null;
  identity: DmPublicIdentity | null;
};

export type DmThread = {
  id: string;
  peer: DmMember;
  lastMessageAt: string | null;
  requestStatus?: 'pending' | 'accepted' | 'declined';
  requestedBy?: string | null;
  unread?: number;
  deliveredSeq?: number;
  readSeq?: number | null;
  muted?: boolean;
  shareReceipts?: boolean;
};

export type DmMessageContext = {
  version: typeof DM_VERSION;
  threadId: string;
  clientId: string;
  senderId: string;
  recipientId: string;
  senderKeyId: string;
  recipientKeyId: string;
};

export type DmEnvelope = DmMessageContext & {
  ciphertext: string;
  iv: string;
};

export type DmMessage = DmEnvelope & {
  seq: number;
  createdAt: string;
};

export type DmDeviceIdentity = DmPublicIdentity & {
  privateKey: CryptoKey;
};

export type DmGroupMember = DmMember & { state: 'active' | 'invited' };
export type DmGroup = {
  id: string;
  name: string;
  ownerId: string;
  revision: number;
  state: 'active' | 'invited';
  lastMessageAt: string | null;
  unread: number;
  members: DmGroupMember[];
};

export type DmGroupMessage = DmMessage & { sender: DmMember };

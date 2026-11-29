export const DM_FILE_MAX = 2 * 1024 * 1024;
export const dmFileTypes = ["image/jpeg", "image/png", "image/webp", "application/pdf"] as const;
export type DmFileType = typeof dmFileTypes[number];

export type DmFile = { id: string; name: string; type: DmFileType; key: string; iv: string };
export type DmText = { text: string; reply?: string; attachment?: DmFile };
type Content = DmText | { reaction: string; value: boolean };
const prefix = '\u001eMoku:';

function parseFile(input: unknown): DmFile | undefined {
  if (!input || typeof input !== 'object') return;
  const file = input as Partial<DmFile>;
  if (typeof file.id !== 'string' || !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(file.id)
    || typeof file.name !== 'string' || !file.name || file.name.length > 90 || /[\x00-\x1f\x7f\\/]/.test(file.name)
    || !file.type || !dmFileTypes.includes(file.type) || typeof file.key !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(file.key)
    || typeof file.iv !== 'string' || !/^[A-Za-z0-9_-]{16}$/.test(file.iv)) return;
  return { id: file.id, name: file.name, type: file.type, key: file.key, iv: file.iv };
}

export function encodeContent(content: Content) {
  if ('text' in content && !content.attachment && !content.reply && !content.text.startsWith(prefix)) return content.text;
  return prefix + JSON.stringify(content);
}

export function contentOf(text: string | null): Content {
  if (text?.startsWith(prefix)) {
    try {
      const value = JSON.parse(text.slice(prefix.length));
      if (typeof value?.reaction === 'string' && typeof value.value === 'boolean') return { reaction: value.reaction, value: value.value };
      if (typeof value?.text === 'string') {
        const attachment = parseFile(value.attachment);
        const reply = typeof value.reply === 'string' ? value.reply : undefined;
        if (value.attachment && !attachment) return { text: 'This attachment is unavailable.' };
        return { text: value.text, reply, attachment };
      }
    } catch { /* Treat older messages with this prefix as text. */ }
  }
  return { text: text ?? 'This message could not be decrypted.' };
}

export function previewOf(text: string) {
  const content = contentOf(text);
  if (!('text' in content)) return '';
  if (content.text.trim()) return content.text.replace(/\s+/g, ' ').trim().slice(0, 130);
  if (content.attachment) return content.attachment.type === 'application/pdf' ? 'PDF attachment' : 'Photo';
  return '';
}

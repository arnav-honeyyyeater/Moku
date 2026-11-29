import 'server-only';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { requireUser } from '@/lib/moku/server/auth';
import { db } from '@/lib/moku/server/db';
import { body, enforceOrigin, fail, json, route } from '@/lib/moku/server/http';
import { limit } from '@/lib/moku/server/rate-limit';
import { dmCursor, dmUuid, readEnvelope, requireDmEnabled } from './server';
import { DM_PAGE_SIZE, type DmGroup, type DmGroupMessage } from './types';

const uid = z.uuid();
const action = z.discriminatedUnion('action', [
  z.object({ action: z.literal('create'), requestId: uid, name: z.string().trim().min(1).max(64), memberIds: z.array(uid).min(2).max(7) }),
  z.object({ action: z.literal('manage'), groupId: uid, kind: z.enum(['accept', 'decline', 'invite', 'remove', 'leave']), memberId: uid.optional() }),
  z.object({ action: z.literal('ack'), groupId: uid, seq: z.number().int().positive().max(10_000_000) }),
  z.object({ action: z.literal('send'), groupId: uid, revision: z.number().int().positive(), clientId: uid, copies: z.array(z.unknown()).min(2).max(8) }),
]);

function enabled() {
  requireDmEnabled();
  if (process.env.DM_GROUPS_ENABLED !== 'true') fail(404, 'group_missing', 'Group not found.');
}

async function groupRpc<T>(name: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await db().rpc(name, args);
  if (!error) return data as T;
  if (error.code === 'P0002') fail(404, 'group_missing', 'Group not found.');
  if (error.code === 'P0001') fail(409, 'group_changed', 'Group members or their safety codes changed. Review the group and retry.');
  if (error.code === '23505') fail(409, 'message_conflict', 'This message conflicts with an existing message.');
  if (error.code === '42501') fail(403, 'group_access', 'The group is full or someone’s Messages or safety settings prevent this action.');
  if (error.code === '22023') fail(400, 'group_invalid', 'Check the group details or choose at least two verified members.');
  console.error('Moku group request failed', error.code);
  fail(503, 'group_unavailable', 'Groups are temporarily unavailable. Try again.');
}

export function readDmGroups(request: Request) {
  return route(async () => {
    enabled();
    const { id } = await requireUser();
    await limit(request, 'read', id);
    const query = new URL(request.url).searchParams;
    if (query.get('resource') !== 'messages') {
      return json({ groups: await groupRpc<DmGroup[]>('moku_dm_group_list', { p_actor: id, p_group: null }) });
    }
    const after = dmCursor(query.get('after'));
    const before = dmCursor(query.get('before'));
    if (after !== undefined && before !== undefined) fail(400, 'invalid_cursor', 'Use one message cursor.');
    const rows = await groupRpc<DmGroupMessage[]>('moku_dm_group_history', {
      p_actor: id, p_group: dmUuid(query.get('groupId')), p_after: after ?? null, p_before: before ?? null,
    });
    return json({ messages: after === undefined ? rows.slice(-DM_PAGE_SIZE) : rows.slice(0, DM_PAGE_SIZE), hasMore: rows.length > DM_PAGE_SIZE });
  });
}

export function writeDmGroups(request: Request) {
  return route(async () => {
    enabled();
    enforceOrigin(request);
    const { id } = await requireUser();
    await limit(request, 'dm-write', id);
    const input = action.parse(await body(request, 96_000));
    switch (input.action) {
      case 'create': {
        const groupId = await groupRpc<string>('moku_dm_group_create', {
          p_actor: id, p_request: input.requestId, p_name: input.name, p_people: input.memberIds,
        });
        const [group] = await groupRpc<DmGroup[]>('moku_dm_group_list', { p_actor: id, p_group: groupId });
        if (!group) fail(404, 'group_missing', 'Group not found.');
        return json({ group }, 201);
      }
      case 'manage':
        if ((input.kind === 'invite' || input.kind === 'remove') && !input.memberId) fail(400, 'group_invalid', 'Choose a group member.');
        await groupRpc('moku_dm_group_action', { p_actor: id, p_group: input.groupId, p_action: input.kind, p_member: input.memberId ?? null, p_seq: null });
        return json({ saved: true });
      case 'ack':
        await groupRpc('moku_dm_group_action', { p_actor: id, p_group: input.groupId, p_action: 'ack', p_member: null, p_seq: input.seq });
        return json({ saved: true });
      case 'send': {
        const copies = input.copies.map((copy) => readEnvelope(id, copy)).sort((a, b) => a.recipientId.localeCompare(b.recipientId));
        if (copies.some((copy) => copy.threadId !== input.groupId || copy.clientId !== input.clientId)) {
          fail(400, 'group_invalid', 'These encrypted copies belong to another message.');
        }
        const digest = createHash('sha256').update(JSON.stringify(copies)).digest('hex');
        const seq = await groupRpc<number>('moku_dm_group_send', {
          p_actor: id, p_group: input.groupId, p_revision: input.revision,
          p_client: input.clientId, p_digest: digest, p_copies: copies,
        });
        return json({ seq });
      }
    }
  });
}

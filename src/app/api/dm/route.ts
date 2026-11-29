import { requireUser } from '@/lib/moku/server/auth';
import { enforceOrigin, fail, json, route } from '@/lib/moku/server/http';
import { limit } from '@/lib/moku/server/rate-limit';
import {
  appendMessage, createInboxIdentity, dmCursor, dmRequestBody, dmUuid, findInboxMember,
  getIdentity, inboxPreviews, inboxThreads, readMessages, requireDmEnabled, searchInboxPeople, startThread, updateConversation,
} from '@/lib/moku/dm/server';

export function GET(request: Request) {
  return route(async () => {
    requireDmEnabled();
    const user = await requireUser();
    await limit(request, 'read', user.id);
    const query = new URL(request.url).searchParams;
    switch (query.get('resource')) {
      case 'identity': return json({ identity: await getIdentity(user.id) });
      case 'threads': return json({ threads: await inboxThreads(user.id) });
      case 'people': return json({ people: await searchInboxPeople(user.id, query.get('q') ?? '') });
      case 'previews': return json({ messages: await inboxPreviews(user.id, query.getAll('thread')) });
      case 'member': return json({ member: await findInboxMember(user.id, query.get('username') ?? '') });
      case 'messages': return json(await readMessages(user.id, dmUuid(query.get('threadId')),
        dmCursor(query.get('after')), dmCursor(query.get('before'))));
      default: return fail(400, 'invalid_resource', 'Choose an Inbox resource.');
    }
  });
}

export function POST(request: Request) {
  return route(async () => {
    requireDmEnabled();
    enforceOrigin(request);
    const user = await requireUser();
    await limit(request, 'dm-write', user.id);
    const body = await dmRequestBody(request);
    switch (body.action) {
      case 'setup': return json({ identity: await createInboxIdentity(user.id, body.identity) });
      case 'start': return json({ thread: await startThread(user.id, dmUuid(body.peerId)) });
      case 'send': return json({ message: await appendMessage(user.id, body.envelope) });
      case 'conversation': await updateConversation(user.id, body); return json({ saved: true });
      default: return fail(400, 'invalid_action', 'Choose an Inbox action.');
    }
  });
}

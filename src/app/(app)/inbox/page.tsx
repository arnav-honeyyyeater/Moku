import { notFound, redirect } from 'next/navigation';
import { Inbox } from '@/components/moku/dm/inbox';
import { NotesRow } from '@/components/moku/notes-row';
import { getUser } from '@/lib/moku/server/auth';

export const dynamic = 'force-dynamic';

export default async function InboxPage({ searchParams }: { searchParams: Promise<{ to?: string; thread?: string; group?: string; share?: string }> }) {
  if (process.env.DM_ENABLED !== 'true') notFound();
  const user = await getUser();
  if (!user) redirect('/auth/login');
  const { to, thread, group, share } = await searchParams;
  const recipient = typeof to === 'string' && /^[a-z0-9_]{3,24}$/.test(to) ? to : undefined;
  const groupsEnabled = process.env.DM_GROUPS_ENABLED === "true";
  const conversationId = groupsEnabled && typeof group === 'string' ? group : thread;
  const target = typeof conversationId === 'string' && /^[a-f0-9-]{36}$/.test(conversationId) ? conversationId : undefined;
  const draft = typeof share === 'string' && /^\/(?:posts\/|library\?table=)[a-f0-9-]{36}$/.test(share) ? share : undefined;

  return (
    <div className="moku-inbox-page">
      <h1 className="sr-only">Messages</h1>
      <Inbox key={user.id} accountId={user.id} recipient={recipient} target={target} draft={draft}
        mediaEnabled={process.env.DM_MEDIA_ENABLED === "true"} groupsEnabled={groupsEnabled} />
      <div className="moku-inbox-notes"><NotesRow /></div>
    </div>
  );
}

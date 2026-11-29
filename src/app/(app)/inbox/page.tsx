import { notFound, redirect } from 'next/navigation';
import { Inbox } from '@/components/moku/dm/inbox';
import { NotesRow } from '@/components/moku/notes-row';
import { getUser } from '@/lib/moku/server/auth';

export const dynamic = 'force-dynamic';

export default async function InboxPage({ searchParams }: { searchParams: Promise<{ to?: string; thread?: string; share?: string }> }) {
  if (process.env.DM_ENABLED !== 'true') notFound();
  const user = await getUser();
  if (!user) redirect('/auth/login');
  const { to, thread, share } = await searchParams;
  const recipient = typeof to === 'string' && /^[a-z0-9_]{3,24}$/.test(to) ? to : undefined;
  const target = typeof thread === 'string' && /^[a-f0-9-]{36}$/.test(thread) ? thread : undefined;
  const draft = typeof share === 'string' && /^\/(?:posts\/|library\?table=)[a-f0-9-]{36}$/.test(share) ? share : undefined;

  return (
    <div className="moku-inbox-page">
      <header className="moku-page-head">
        <div>
          <h1>Messages</h1>
          <p>Encrypted conversations with people in your study space.</p>
        </div>
      </header>
      <Inbox key={user.id} accountId={user.id} recipient={recipient} target={target} draft={draft} />
      <div className="moku-inbox-notes"><NotesRow /></div>
    </div>
  );
}

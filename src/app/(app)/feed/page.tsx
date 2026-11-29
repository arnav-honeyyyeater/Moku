import { FeedView } from "@/components/moku/feed-view";
import { getUser } from "@/lib/moku/server/auth";

export default async function FeedPage({ searchParams }: { searchParams: Promise<{ tag?: string; filter?: string }> }) {
  const [user, { tag, filter }] = await Promise.all([getUser(), searchParams]);
  return <FeedView viewerId={user?.id} inboxEnabled={process.env.DM_ENABLED === "true"}
    initialFilter={filter === "questions" ? filter : "all"}
    initialTag={typeof tag === "string" ? tag.trim().slice(0, 32) : ""}
  />;
}

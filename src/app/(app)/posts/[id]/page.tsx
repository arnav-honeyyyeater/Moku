import { PostDetail } from "@/components/moku/feed-view";
import { getUser } from "@/lib/moku/server/auth";

export default async function PostPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const [{ id }, user] = await Promise.all([params, getUser()]);
  return <PostDetail id={id} viewerId={user?.id} inboxEnabled={process.env.DM_ENABLED === "true"} />;
}

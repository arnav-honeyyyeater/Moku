import { FeedView } from "@/components/moku/feed-view";
import { getUser } from "@/lib/moku/server/auth";

export default async function FeedPage() {
  const user = await getUser();
  return <FeedView viewerId={user?.id} inboxEnabled={process.env.DM_ENABLED === "true"} />;
}

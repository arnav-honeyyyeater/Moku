import { NotificationsView } from "@/components/moku/notifications-view";
import { getUser } from "@/lib/moku/server/auth";

export default async function NotificationsPage() {
  const user = await getUser();
  return <NotificationsView viewerId={user?.id} />;
}

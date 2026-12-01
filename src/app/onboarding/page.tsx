import { redirect } from "next/navigation";
import { OnboardingView } from "@/components/moku/onboarding-view";
import { getUser } from "@/lib/moku/server/auth";
import { getProfile } from "@/lib/moku/server/profile";

export default async function OnboardingPage() {
  const user = await getUser();
  if (!user) redirect("/auth/login");
  if (await getProfile(user.id)) redirect("/desk");
  return <OnboardingView key={user.id} userId={user.id} inboxEnabled={process.env.DM_ENABLED === "true"} />;
}

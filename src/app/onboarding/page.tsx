import { redirect } from "next/navigation";
import { AuthFrame } from "@/components/moku/auth-frame";
import { ProfileForm } from "@/components/moku/profile-view";
import { getUser } from "@/lib/moku/server/auth";
import { getProfile } from "@/lib/moku/server/profile";

export default async function OnboardingPage() {
  const user = await getUser();
  if (!user) redirect("/auth/login");
  if (await getProfile(user.id)) redirect("/feed");
  return (
    <AuthFrame>
      <section className="moku-auth-panel" aria-labelledby="profile-title">
        <h1 id="profile-title">Make it yours.</h1>
        <p>Choose how other students will see you on Moku.</p>
        <ProfileForm />
      </section>
    </AuthFrame>
  );
}

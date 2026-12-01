import Link from "next/link";
import { AppearanceControl } from "@/components/moku/appearance-control";
import { MemberSettingsForm } from "@/components/moku/member-settings";
import { PresenceSettings } from "@/components/moku/presence-settings";

export default function SettingsPage() {
  return (
    <div className="moku-narrow">
      <header className="moku-page-head"><h1>Settings</h1></header>
      <section className="moku-settings-section" aria-labelledby="appearance-title">
        <h2 id="appearance-title">Your reading room</h2>
        <AppearanceControl />
      </section>
      <MemberSettingsForm />
      <PresenceSettings />
      <section className="moku-settings-section" aria-labelledby="getting-started-title">
        <h2 id="getting-started-title">Getting started</h2>
        <Link className="moku-subtle-link" href="/settings/tour">Take the Moku tour</Link>
      </section>
      <section className="moku-settings-section" aria-labelledby="account-settings-title">
        <h2 id="account-settings-title">Account</h2>
        <Link className="moku-subtle-link" href="/profile">Edit your profile</Link>
        <Link className="moku-subtle-link" href="/privacy">Privacy policy</Link>
      </section>
    </div>
  );
}

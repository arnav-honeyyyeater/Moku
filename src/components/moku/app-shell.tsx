"use client";

import { createContext, useContext, type ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { BookOpen, CircleUserRound, Compass, Inbox, Timer } from "lucide-react";
import { Brand } from "./brand";
import { PersonAvatar } from "./person-avatar";
import type { Profile } from "./types";

const destinations = [
  { href: "/feed", label: "Feed", mobile: "Feed", icon: BookOpen },
  { href: "/discover", label: "Discover", mobile: "Discover", icon: Compass },
  { href: "/focus", label: "Focus", mobile: "Focus", icon: Timer },
  { href: "/inbox", label: "Inbox", mobile: "Inbox", icon: Inbox },
  {
    href: "/profile",
    label: "My profile",
    mobile: "Profile",
    icon: CircleUserRound,
  },
] as const;

const AppProfile = createContext<Profile | null>(null);

export function useAppProfile() {
  return useContext(AppProfile);
}

export function AppShell({
  children,
  profile,
  inboxEnabled,
}: {
  children: ReactNode;
  profile: Profile;
  inboxEnabled: boolean;
}) {
  const path = usePathname();
  const segment = path.split("/", 2)[1];
  const section = segment === "posts" ? "/feed" : segment === "u" ? "/discover" : `/${segment}`;
  const visible = destinations.filter(
    (destination) => destination.href !== "/inbox" || inboxEnabled,
  );

  function current(href: string) {
    if (path === href) return "page";
    if (section === href) return "location";
  }

  return (
    <div className="moku-shell">
      <a href="#moku-main" className="moku-skip">
        Skip to content
      </a>
      <aside className="moku-sidebar">
        <Brand href="/feed" />
        <nav className="moku-side-nav" aria-label="Main navigation">
          {visible.map(({ href, label, icon: Icon }) => (
            <Link
              href={href}
              key={href}
              aria-current={current(href)}
            >
              <Icon size={20} aria-hidden="true" />
              {label}
            </Link>
          ))}
        </nav>
        <Link href="/profile" className="moku-sidebar-person">
          <PersonAvatar person={profile} />
          <span>
            <strong>{profile.displayName}</strong>
            <small>@{profile.username}</small>
          </span>
        </Link>
      </aside>
      <div className="moku-app-body">
        <header className="moku-mobile-head">
          <Brand href="/feed" />
          <Link href="/profile" aria-label="My profile">
            <PersonAvatar size="sm" person={profile} />
          </Link>
        </header>
        <main className="moku-content" id="moku-main" tabIndex={-1}>
          <AppProfile.Provider value={profile}>{children}</AppProfile.Provider>
        </main>
      </div>
      <nav className="moku-mobile-nav" aria-label="Main navigation">
        {visible.map(({ href, mobile, icon: Icon }) => (
          <Link
            href={href}
            key={href}
            aria-current={current(href)}
          >
            <Icon size={21} aria-hidden="true" />
            <span>{mobile}</span>
          </Link>
        ))}
      </nav>
    </div>
  );
}

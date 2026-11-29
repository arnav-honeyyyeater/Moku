"use client";

import { createContext, useContext, useEffect, useRef, type ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ArrowUpRight, BookOpen, CircleUserRound, Compass, Inbox, Timer } from "lucide-react";
import { Brand } from "./brand";
import { countdown } from "./client";
import { PersonAvatar } from "./person-avatar";
import { useStudy } from "./study-provider";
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

function ActiveStudyLink({ mobile }: { mobile?: boolean }) {
  const { state, remainingMs } = useStudy();
  const session = state?.session;
  if (!session) return null;
  const phase = session.phase === "break" ? "Break" : "Focus";
  const status = session.status === "paused" ? phase + " paused" : phase + " in progress";
  return (
    <Link href="/focus" className={"moku-session-link " + (mobile ? "moku-mobile-session" : "moku-sidebar-session")}>
      <span className="moku-session-info">
        <span>{status}</span>
        <strong>{session.topic || "Focus room"}</strong>
      </span>
      <span className="moku-session-time" role="timer" aria-label="Time remaining" aria-live="off">{countdown(remainingMs)}</span>
      <ArrowUpRight size={16} aria-hidden="true" />
      <span className="sr-only">Return to Focus</span>
    </Link>
  );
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
  const appBody = useRef<HTMLDivElement>(null);
  const segment = path.split("/", 2)[1];
  const section = segment === "posts" ? "/feed" : segment === "u" ? "/discover" : `/${segment}`;
  const visible = destinations.filter(
    (destination) => destination.href !== "/inbox" || inboxEnabled,
  );

  useEffect(() => {
    if (appBody.current) appBody.current.scrollTop = 0;
  }, [path]);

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
        {section !== "/focus" && <ActiveStudyLink />}
        <Link href="/profile" className="moku-sidebar-person">
          <PersonAvatar person={profile} />
          <span>
            <strong>{profile.displayName}</strong>
            <small>@{profile.username}</small>
          </span>
        </Link>
      </aside>
      <div className="moku-app-body" ref={appBody}>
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
      {section !== "/focus" && <ActiveStudyLink mobile />}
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

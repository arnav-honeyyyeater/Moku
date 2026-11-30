"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ArrowUpRight, Bell, BookOpen, Bookmark, ChartNoAxesColumn, CircleUserRound, Compass, Ellipsis, House, Inbox, Notebook, Settings, Timer } from "lucide-react";
import { getInitials } from "@/lib/utils";
import { Brand } from "./brand";
import { countdown, request } from "./client";
import { PersonAvatar } from "./person-avatar";
import { useMokuRealtime } from "./realtime";
import { useStudy } from "./study-provider";
import type { Profile } from "./types";

const destinations = [
  { href: "/desk", label: "My Desk", mobile: "Desk", icon: House },
  { href: "/feed", label: "Feed", mobile: "Feed", icon: BookOpen },
  { href: "/focus", label: "Focus", mobile: "Focus", icon: Timer },
  { href: "/library", label: "Library", mobile: "Library", icon: Compass },
  { href: "/inbox", label: "Messages", mobile: "Messages", icon: Inbox },
] as const;

const secondary = [
  { href: "/subjects", label: "Subjects", icon: Notebook },
  { href: "/bookshelf", label: "Bookshelf", icon: Bookmark },
  { href: "/progress", label: "Progress", icon: ChartNoAxesColumn },
  { href: "/notifications", label: "Notifications", icon: Bell },
  { href: "/profile", label: "My profile", icon: CircleUserRound },
  { href: "/settings", label: "Settings", icon: Settings },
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
  const more = useRef<HTMLDetailsElement>(null);
  const { state } = useStudy();
  const [activity, setActivity] = useState({ unread: 0, quietFocus: true });
  const refreshActivity = useCallback(() => {
    request<{ unread: number; quietFocus: boolean }>("/api/notifications?limit=1").then(setActivity).catch(() => {});
  }, []);
  useMokuRealtime(`moku:user:${profile.id}`, refreshActivity, "notification:changed");
  useEffect(() => {
    refreshActivity();
    window.addEventListener("moku:notifications-read", refreshActivity);
    return () => window.removeEventListener("moku:notifications-read", refreshActivity);
  }, [refreshActivity]);
  const unread = activity.quietFocus && state?.session?.phase === "focus" && state.session.status === "running" ? 0 : activity.unread;
  const segment = path.split("/", 2)[1];
  const section = segment === "posts" ? "/feed" : segment === "u" || segment === "discover" ? "/library" : `/${segment}`;
  const visible = destinations.filter(
    (destination) => destination.href !== "/inbox" || inboxEnabled,
  );

  useEffect(() => {
    if (appBody.current) appBody.current.scrollTop = 0;
    if (more.current) more.current.open = false;
  }, [path]);

  function current(href: string) {
    if (path === href) return "page";
    if (section === href) return "location";
  }

  function badge(href: string) {
    return href === "/notifications" && !!unread && <span className="moku-unread-count" aria-label={`${unread} unread`}>{Math.min(unread, 99)}{unread > 99 ? "+" : ""}</span>;
  }

  return (
    <div className="moku-shell">
      <a href="#moku-main" className="moku-skip">
        Skip to content
      </a>
      <aside className="moku-sidebar">
        <Brand href="/desk" />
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
        <nav className="moku-side-nav moku-side-nav--secondary" aria-label="Account and settings">
          {secondary.map(({ href, label, icon: Icon }) => (
            <Link href={href} key={href} aria-current={current(href)}><Icon size={18} aria-hidden="true" />{label}{badge(href)}</Link>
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
          <Brand href="/desk" />
          <div className="moku-mobile-account">
            <Link href="/profile" aria-label={`${getInitials(profile.displayName)}, my profile`}><PersonAvatar size="sm" person={profile} /></Link>
            <details className="moku-mobile-more" ref={more} onKeyDown={(event) => {
              if (event.key === "Escape") {
                event.currentTarget.open = false;
                event.currentTarget.querySelector("summary")?.focus();
              }
            }}>
              <summary className="moku-icon-button" aria-label={unread ? "More destinations, unread notifications" : "More destinations"}><Ellipsis size={22} aria-hidden="true" />{!!unread && <span className="moku-menu-dot" aria-hidden="true" />}</summary>
              <nav aria-label="More destinations">
                {secondary.map(({ href, label, icon: Icon }) => (
                  <Link href={href} key={href} aria-current={current(href)}><Icon size={18} aria-hidden="true" />{label}{badge(href)}</Link>
                ))}
              </nav>
            </details>
          </div>
        </header>
        <main className="moku-content moku-route-entry" key={path} id="moku-main" tabIndex={-1}>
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
            data-focus-link={href === "/focus" || undefined}
          >
            <Icon size={21} aria-hidden="true" />
            <span>{mobile}</span>
          </Link>
        ))}
      </nav>
    </div>
  );
}

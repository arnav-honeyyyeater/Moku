"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowUpRight, LayoutGrid, List, Radio, Search, X } from "lucide-react";
import { statusLabels } from "@/lib/moku/library-types";
import { countdown, errorText, request } from "./client";
import { PersonAvatar } from "./person-avatar";
import { useMokuRealtime } from "./realtime";
import type { Discovery } from "./types";

export function DiscoverView({ embedded = false }: { embedded?: boolean }) {
  const [input, setInput] = useState("");
  const [libraryMap, setLibraryMap] = useState(embedded);
  const [result, setResult] = useState<{
    term: string;
    items: Discovery[];
    error: string;
  }>();
  const [version, setVersion] = useState(0);
  const [now, setNow] = useState(0);
  const term = input.trim().replace(/^[@#]/, "");
  const visible = result?.term === term ? result : undefined;
  const hasLive = visible?.items.some((item) => item.live);

  useMokuRealtime("moku:discover", () => setVersion((value) => value + 1));

  useEffect(() => {
    const controller = new AbortController();
    let loading = false;
    async function search() {
      if (loading) return;
      loading = true;
      try {
        const { items } = await request<{ items: Discovery[] }>(
          `/api/discover?q=${encodeURIComponent(term)}`,
          { signal: controller.signal },
        );
        if (!controller.signal.aborted) {
          setNow(Date.now());
          setResult({ term, items, error: "" });
        }
      } catch (error) {
        if (!controller.signal.aborted)
          setResult({ term, items: [], error: errorText(error) });
      } finally {
        loading = false;
      }
    }
    const timer = window.setTimeout(() => void search(), term ? 350 : 0);
    const recheck = () => {
      if (!document.hidden) void search();
    };
    const poll = window.setInterval(recheck, 12_000);
    document.addEventListener("visibilitychange", recheck);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
      window.clearInterval(poll);
      document.removeEventListener("visibilitychange", recheck);
    };
  }, [term, version]);

  useEffect(() => {
    if (!hasLive) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [hasLive]);

  const active =
    visible?.items.filter(
      (item) => item.activity?.status === "focusing"
        ? !item.activity.deadlineAt || Date.parse(item.activity.deadlineAt) > now
        : item.live && Date.parse(item.live.deadlineAt) > now,
    ) ?? [];
  const activeIds = new Set(active.map(({ profile }) => profile.id));
  const people =
    visible?.items.filter(({ profile }) => !activeIds.has(profile.id)) ?? [];
  const matches = term ? [] : (visible?.items ?? []).filter((item) => item.sharedInterests?.length)
    .sort((first, second) => Number(second.activity?.status === "looking") - Number(first.activity?.status === "looking")
      || (second.sharedInterests?.length ?? 0) - (first.sharedInterests?.length ?? 0)).slice(0, 4);

  return (
    <div className="moku-library">
      {!embedded && <header className="moku-page-head">
        <div>
          <h1>Discover</h1>
          <p>See who’s in the library, or find someone by name or study tag.</p>
        </div>
      </header>}
      <div className="moku-library-body">
        <div className="moku-search" role="search">
          <Search size={21} />
          <label className="sr-only" htmlFor="moku-discover-query">
            Search by name, username, or study tag
          </label>
          <input
            id="moku-discover-query"
            type="search"
            autoComplete="off"
            className="moku-input"
            placeholder="Name, username, or study tag"
            value={input}
            onChange={(event) =>
              setInput([...event.target.value].slice(0, 64).join(""))
            }
          />
          {input && (
            <button
              className="moku-icon-button"
              type="button"
              aria-label="Clear search"
              onClick={() => {
                setInput("");
                document.getElementById("moku-discover-query")?.focus();
              }}
            >
              <X size={17} />
            </button>
          )}
        </div>
        {!visible ? (
          <p className="moku-route-loading" role="status">
            {term ? "Searching…" : "Finding people…"}
          </p>
        ) : visible.error ? (
          <section className="moku-empty">
            <p className="moku-error" role="alert">
              {visible.error}
            </p>
            <button
              className="moku-button"
              type="button"
              onClick={() => {
                setResult(undefined);
                setVersion((value) => value + 1);
              }}
            >
              Try again
            </button>
          </section>
        ) : (
          <>
            {(!term || active.length > 0) && (
              <section
                className="moku-discover-section"
                aria-labelledby="moku-live-title"
              >
                <header className="moku-section-head">
                  <div>
                    <Radio size={18} aria-hidden="true" />
                    <h2 id="moku-live-title">Studying now</h2>
                    {active.length > 0 && <span className="moku-live-count">{active.length} live</span>}
                  </div>
                  {!term && (
                    <div className="moku-library-views" role="group" aria-label="Library view">
                      <button type="button" aria-pressed={!libraryMap} onClick={() => setLibraryMap(false)}>
                        <List size={16} aria-hidden="true" /> List
                      </button>
                      <button type="button" aria-pressed={libraryMap} onClick={() => setLibraryMap(true)}>
                        <LayoutGrid size={15} aria-hidden="true" /> Desks
                      </button>
                    </div>
                  )}
                </header>
                {libraryMap && !term ? (
                  <Desks active={active} now={now} showList={() => setLibraryMap(false)} />
                ) : active.length > 0 ? (
                  <ul className="moku-discover-list">
                    {active.map((item) => (
                      <Person key={item.profile.id} item={item} now={now} />
                    ))}
                  </ul>
                ) : (
                  <div className="moku-live-empty">
                    <p>No shared focus sessions are visible right now.</p>
                    <Link className="moku-subtle-link" href="/focus">
                      Start a session
                    </Link>
                  </div>
                )}
              </section>
            )}
            {!!matches.length && <section className="moku-discover-section" aria-labelledby="moku-partner-title">
              <header className="moku-section-head"><div><h2 id="moku-partner-title">Study partners</h2></div></header>
              <ul className="moku-discover-list">{matches.map((item) => <Person key={item.profile.id} item={item} now={now} showMatches />)}</ul>
            </section>}
            {!!people.length && (
              <section
                className="moku-discover-section"
                aria-labelledby="moku-people-title"
              >
                <header className="moku-section-head">
                  <div>
                    <h2 id="moku-people-title">
                      {term ? "People matching your search" : "People in the library"}
                    </h2>
                  </div>
                </header>
                <ul className="moku-discover-list">
                  {people.map((item) => (
                    <Person
                      key={item.profile.id}
                      item={{ ...item, live: null }}
                      now={now}
                    />
                  ))}
                </ul>
              </section>
            )}
            {term && !active.length && !people.length && (
              <p className="moku-empty">
                {term.length === 1
                  ? "Enter at least two characters to search."
                  : `No people match “${term}”.`}
              </p>
            )}
          </>
        )}
      </div>
    </div>
  );
}

function DeskIllustration({ occupied }: { occupied?: boolean }) {
  return (
    <svg className="moku-desk-art" viewBox="0 0 88 54" width="88" height="54" fill="none" aria-hidden="true">
      <path d="M8 30h72v7H8zM14 37v13m60-13v13M12 50h64" fill={occupied ? "var(--sage)" : "none"} stroke="currentColor" strokeWidth="1.5" />
      <path d="M27 16c6-2 12-1 17 3 5-4 11-5 17-3v11c-6-2-12-1-17 2-5-3-11-4-17-2V16Zm17 3v10" fill="var(--panel)" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" />
      <path d="m69 25 5-10-3-5m-4 15h9M67 8l5-1 3 6-7 2-1-7Z" fill={occupied ? "var(--amber)" : "none"} stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" />
    </svg>
  );
}

function Desks({ active, now, showList }: { active: Discovery[]; now: number; showList: () => void }) {
  const occupied = active.slice(0, 8);
  return (
    <>
      <ul className="moku-study-desks" aria-label="Study desks">
        {occupied.map(({ profile, live, activity }) => (
          <li key={profile.id} data-occupied>
            <Link href={"/u/" + encodeURIComponent(profile.username)}>
              <DeskIllustration occupied />
              <strong>{profile.displayName}</strong>
              <span>{activity?.subject || live?.topic || "Focus block"}</span>
              {live && <span className="moku-desk-time">{countdown(Date.parse(live.deadlineAt) - now)} left</span>}
            </Link>
          </li>
        ))}
        {Array.from({ length: Math.max(0, 4 - occupied.length) }, (_, index) => (
          <li key={"open-" + index}>
            <DeskIllustration />
            <span>Open desk</span>
          </li>
        ))}
      </ul>
      {active.length === 0 && (
        <div className="moku-live-empty">
          <p>The desks are open. Start a focus block to take a seat.</p>
          <Link className="moku-subtle-link" href="/focus">Start a session</Link>
        </div>
      )}
      {active.length > occupied.length && (
        <button className="moku-subtle-link moku-more-desks" type="button" onClick={showList}>See all {active.length} in the list</button>
      )}
    </>
  );
}

function Person({ item, now, showMatches = false }: { item: Discovery; now: number; showMatches?: boolean }) {
  const { profile, live, activity } = item;
  return (
    <li
      className={
        live || activity?.status === "focusing"
          ? "moku-discover-card moku-discover-card--live"
          : "moku-discover-card"
      }
    >
      <Link href={`/u/${encodeURIComponent(profile.username)}`}>
        <PersonAvatar person={profile} size="lg" />
        <div className="moku-discover-person">
          <strong>{profile.displayName}</strong>
          <span>@{profile.username}</span>
          {activity && <p>{statusLabels[activity.status]}{activity.subject && ` · ${activity.subject}`}</p>}
          {showMatches && !!item.sharedInterests?.length && <p>Shared interests · {item.sharedInterests.join(", ")}</p>}
          {!activity && !!profile.studyTags.length && <p>{profile.studyTags.join(" · ")}</p>}
        </div>
        {live && (
          <span
            className="moku-live-countdown"
            aria-label={`${countdown(Date.parse(live.deadlineAt) - now)} remaining`}
          >
            <span />
            {countdown(Date.parse(live.deadlineAt) - now)}
          </span>
        )}
        <ArrowUpRight size={18} aria-hidden="true" />
      </Link>
    </li>
  );
}

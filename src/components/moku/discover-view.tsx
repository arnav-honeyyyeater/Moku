"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowUpRight, Radio, Search, X } from "lucide-react";
import { countdown, errorText, request } from "./client";
import { PersonAvatar } from "./person-avatar";
import { useMokuRealtime } from "./realtime";
import type { Discovery } from "./types";

export function DiscoverView() {
  const [input, setInput] = useState("");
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
      (item) => item.live && Date.parse(item.live.deadlineAt) > now,
    ) ?? [];
  const activeIds = new Set(active.map(({ profile }) => profile.id));
  const people =
    visible?.items.filter(({ profile }) => !activeIds.has(profile.id)) ?? [];

  return (
    <div className="moku-library">
      <header className="moku-page-head">
        <div>
          <h1>Discover</h1>
          <p>See who’s in the library, or find someone by name or study tag.</p>
        </div>
      </header>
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
                    <Radio size={18} />
                    <h2 id="moku-live-title">Studying now</h2>
                  </div>
                  {active.length > 0 && <span>{active.length} live</span>}
                </header>
                {active.length > 0 ? (
                  <ul className="moku-discover-list">
                    {active.map((item) => (
                      <Person key={item.profile.id} item={item} now={now} />
                    ))}
                  </ul>
                ) : (
                  <div className="moku-live-empty">
                    <p>No one is focusing right now.</p>
                    <Link className="moku-subtle-link" href="/focus">
                      Start a session
                    </Link>
                  </div>
                )}
              </section>
            )}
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

function Person({ item, now }: { item: Discovery; now: number }) {
  const { profile, live } = item;
  return (
    <li
      className={
        live
          ? "moku-discover-card moku-discover-card--live"
          : "moku-discover-card"
      }
    >
      <Link href={`/u/${encodeURIComponent(profile.username)}`}>
        <PersonAvatar person={profile} size="lg" />
        <div className="moku-discover-person">
          <strong>{profile.displayName}</strong>
          <span>@{profile.username}</span>
          {live?.topic ? (
            <p>{live.topic}</p>
          ) : (
            !!profile.studyTags.length && <p>{profile.studyTags.join(" · ")}</p>
          )}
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

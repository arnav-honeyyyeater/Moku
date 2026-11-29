"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Radio, UsersRound } from "lucide-react";
import { statusLabels, type Activity, type Presence } from "@/lib/moku/library-types";
import { useAppProfile } from "./app-shell";
import { errorText, json, request } from "./client";
import { PersonAvatar } from "./person-avatar";
import { useMokuRealtime } from "./realtime";
import type { Profile } from "./types";

export function FocusSharing() {
  const [audience, setAudience] = useState<Presence["audience"]>();
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    void request<Presence>("/api/library/presence", { signal: controller.signal })
      .then((presence) => setAudience(presence.audience)).catch(() => {});
    return () => controller.abort();
  }, []);

  async function change() {
    if (busy) return;
    setBusy(true);
    setNotice("");
    try {
      const result = await request<Pick<Presence, "audience">>("/api/library/presence", json("PATCH", {
        audience: audience === "private" ? "connections" : "private",
      }));
      setAudience(result.audience);
      setNotice(result.audience === "connections" ? "Friends can now see when you focus." : "Your focus status is private.");
    } catch (error) {
      setNotice(errorText(error));
    } finally {
      setBusy(false);
    }
  }

  if (!audience) return null;
  return <div className="moku-focus-sharing">
    <button type="button" className="moku-button" disabled={busy} onClick={() => void change()}>
      <UsersRound size={15} aria-hidden="true" />
      {audience === "private" ? "Share focus with friends" : "Make focus private"}
    </button>
    {audience !== "private" && <small>Visible to {audience === "campus" ? "signed-in students" : "mutual follows"}</small>}
    <span role="status" className="sr-only">{notice}</span>
    {notice && <small aria-hidden="true">{notice}</small>}
  </div>;
}

type FriendSnapshot = { connections: number; studying: { profile: Profile; activity: Activity }[] };

export function FriendFocus() {
  const viewer = useAppProfile();
  const [snapshot, setSnapshot] = useState<FriendSnapshot>();
  const [error, setError] = useState("");
  const [version, update] = useState(0);
  const reload = useCallback(() => update((count) => count + 1), []);
  useMokuRealtime(viewer ? `moku:user:${viewer.id}` : undefined, reload, "friend-focus:changed");

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const result = await request<FriendSnapshot>("/api/library/friends", { signal: controller.signal });
        if (!controller.signal.aborted) { setSnapshot(result); setError(""); }
      } catch (cause) {
        if (!controller.signal.aborted) setError(errorText(cause));
      }
    }
    void load();
    function recheck() {
      if (!document.hidden) void load();
    }
    const interval = window.setInterval(recheck, 15_000);
    window.addEventListener("focus", recheck);
    document.addEventListener("visibilitychange", recheck);
    return () => {
      controller.abort();
      window.clearInterval(interval);
      window.removeEventListener("focus", recheck);
      document.removeEventListener("visibilitychange", recheck);
    };
  }, [version]);

  return <section className="moku-work-section moku-friend-focus" aria-labelledby="friend-focus-title">
    <div><h2 id="friend-focus-title">Friends studying</h2><FocusSharing /></div>
    {error && <p role="status">{error} <button className="moku-subtle-link" type="button" onClick={reload}>Try again</button></p>}
    {!snapshot && !error && <p className="moku-muted" role="status">Checking friends’ focus status…</p>}
    {snapshot && !snapshot.studying.length && <p className="moku-muted">{snapshot.connections
      ? "Friends appear here when they share a study session."
      : "Follow each other to see shared study sessions here."}</p>}
    {!!snapshot?.studying.length && <ul>
      {snapshot.studying.map(({ profile, activity }) => <li key={profile.id}>
        <Link href={`/u/${profile.username}`}>
          <PersonAvatar person={profile} size="sm" />
          <span><strong>{profile.displayName}</strong><small><Radio aria-hidden="true" size={12} /> {statusLabels[activity.status]}
            {activity.subject && ` · ${activity.subject}`}</small></span>
        </Link>
      </li>)}
    </ul>}
  </section>;
}

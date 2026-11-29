"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowRight, Bell, Check } from "lucide-react";
import { formatRelativeTime } from "@/lib/utils";
import { errorText, json, request } from "./client";
import { PersonAvatar } from "./person-avatar";
import { useMokuRealtime } from "./realtime";
import type { Profile } from "./types";

const labels = {
  follow: "followed you", reply: "replied to a discussion", accepted: "accepted your answer",
  reaction: "hearted your post", message: "sent a message", request: "requested a conversation",
  invitation: "invited you to study", deadline: "An assignment is due soon", session: "A study table is ready",
};

type Notice = { id: string; actor: Profile | null; kind: keyof typeof labels; path: string; createdAt: string; readAt: string | null };
export type NoticePage = { items: Notice[]; nextCursor: string | null; unread: number; quietFocus: boolean };

export function NotificationsView({ viewerId }: { viewerId?: string }) {
  const [page, setPage] = useState<NoticePage>();
  const [generation, setGeneration] = useState(0);
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  useMokuRealtime(viewerId && `moku:user:${viewerId}`, () => setGeneration((value) => value + 1), "notification:changed", false);
  useEffect(() => {
    const controller = new AbortController();
    request<NoticePage>("/api/notifications", { signal: controller.signal })
      .then((value) => { if (!controller.signal.aborted) setPage(value); })
      .catch((cause) => { if (!controller.signal.aborted) setError(errorText(cause)); });
    return () => controller.abort();
  }, [generation]);

  async function mark(id: string | null) {
    try {
      await request("/api/notifications", json("PATCH", { id }));
      setGeneration((value) => value + 1);
      window.dispatchEvent(new Event("moku:notifications-read"));
    } catch (cause) { setError(errorText(cause)); }
  }

  async function more() {
    if (!page?.nextCursor || pending) return;
    setPending(true);
    try {
      const value = await request<NoticePage>(`/api/notifications?cursor=${encodeURIComponent(page.nextCursor)}`);
      setPage({ ...value, items: [...page.items, ...value.items] });
    } catch (cause) { setError(errorText(cause)); }
    finally { setPending(false); }
  }

  return <div className="moku-narrow">
    <header className="moku-page-head"><h1>Notifications</h1>
      {!!page?.unread && <button type="button" className="moku-button" onClick={() => void mark(null)}><Check size={17} aria-hidden="true" /> Mark all read</button>}
    </header>
    {error && <p role="alert" className="moku-error">{error} <button type="button" className="moku-subtle-link" onClick={() => { setError(""); setGeneration((value) => value + 1); }}>Try again</button></p>}
    {!page && !error && <p className="moku-route-loading" role="status">Loading notifications…</p>}
    {page?.items.length === 0 && <div className="moku-empty"><Bell size={24} aria-hidden="true" /><p>You’re caught up.</p></div>}
    <ul className="moku-notice-list">{page?.items.map((item) => <li key={item.id} data-unread={!item.readAt || undefined}>
      <Link href={item.path} onClick={() => { if (!item.readAt) void mark(item.id); }}>
        {item.actor?.id ? <PersonAvatar person={item.actor} size="sm" /> : <Bell size={18} aria-hidden="true" />}
        <span>{item.actor?.displayName && <strong>{item.actor.displayName} </strong>}{labels[item.kind]}<small>{formatRelativeTime(item.createdAt)}</small></span>
        <ArrowRight size={16} aria-hidden="true" />
      </Link>
    </li>)}</ul>
    {!!page?.nextCursor && <button className="moku-button moku-more" type="button" disabled={pending} onClick={() => void more()}>More notifications</button>}
  </div>;
}

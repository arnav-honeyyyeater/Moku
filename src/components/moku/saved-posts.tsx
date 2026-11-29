"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Bookmark, ExternalLink } from "lucide-react";
import { errorText, json, request, studyDuration } from "./client";
import type { Post } from "./types";

type SavedPage = { items: Post[]; nextCursor: string | null };

export function SavedPosts() {
  const [data, setData] = useState<SavedPage>();
  const [query, setQuery] = useState("");
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    request<SavedPage>("/api/feed?filter=saved&limit=30", { signal: controller.signal })
      .then((result) => { if (!controller.signal.aborted) setData(result); })
      .catch((cause) => { if (!controller.signal.aborted) setError(errorText(cause)); });
    return () => controller.abort();
  }, [revision]);
  const results = data?.items.filter((post) => [post.text, post.studyLabel, post.author.displayName, ...(post.tags ?? [])].some((item) => item?.toLowerCase().includes(query.trim().toLowerCase())));

  async function remove(id: string) {
    setPending(true);
    setError("");
    try {
      await request(`/api/feed/${id}/actions`, json("PATCH", { action: "bookmark", value: false }));
      setData((current) => current && { ...current, items: current.items.filter((item) => item.id !== id) });
    } catch (cause) { setError(errorText(cause)); }
    finally { setPending(false); }
  }

  async function more() {
    if (!data?.nextCursor || pending) return;
    setPending(true);
    try {
      const next = await request<SavedPage>(`/api/feed?filter=saved&limit=30&cursor=${encodeURIComponent(data.nextCursor)}`);
      setData({ ...next, items: [...data.items, ...next.items] });
    } catch (cause) { setError(errorText(cause)); }
    finally { setPending(false); }
  }

  return <section className="moku-settings-section" aria-labelledby="saved-posts-title">
    <h2 id="saved-posts-title">Saved posts</h2>
    <label className="moku-composer-label">Search saved posts<input className="moku-input" type="search" value={query} onChange={(event) => setQuery(event.currentTarget.value)} /></label>
    {error && <p className="moku-error" role="alert">{error} {!data && <button className="moku-subtle-link" type="button" onClick={() => { setError(""); setRevision((value) => value + 1); }}>Try again</button>}</p>}
    {!data && !error && <p role="status" className="moku-route-loading">Loading saved posts…</p>}
    {results?.length === 0 && <div className="moku-empty"><Bookmark size={23} aria-hidden="true" />
      <p>{query ? "No matching saved posts in this view." : "Save a post from the Common Room to find it here."}</p>
      {!query && <Link className="moku-subtle-link" href="/feed">Open Feed</Link>}</div>}
    <ul className="moku-restricted-list">{results?.map((post) => <li key={post.id}>
      <Link href={`/posts/${post.id}`} className="moku-subtle-link">{post.text?.slice(0, 120) || post.studyLabel || (post.studySeconds ? studyDuration(post.studySeconds) + " focus log" : "Photo post")}<ExternalLink size={14} aria-hidden="true" /></Link>
      <button className="moku-icon-button" disabled={pending} aria-label="Remove saved post" type="button" onClick={() => void remove(post.id)}><Bookmark size={17} fill="currentColor" /></button>
    </li>)}</ul>
    {data?.nextCursor && <button className="moku-button" type="button" disabled={pending} onClick={() => void more()}>More saved posts</button>}
  </section>;
}

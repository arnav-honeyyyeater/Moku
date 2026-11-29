"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Bookmark,
  CalendarDays,
  FileText,
  Heart,
  ImagePlus,
  MessageCircle,
  Pencil,
  Plus,
  Share2,
  Timer,
  Trash2,
  X,
} from "lucide-react";
import { formatRelativeTime } from "@/lib/utils";
import {
  ApiError,
  errorText,
  imageError,
  json,
  request,
  studyDuration,
} from "./client";
import styles from "./feed-view.module.css";
import { NotesRow } from "./notes-row";
import { PersonAvatar } from "./person-avatar";
import { PdfPreview } from "./pdf-preview";
import { useMokuRealtime } from "./realtime";
import type { Comment, Post, PostType } from "./types";

interface PostsPage {
  items: Post[];
  nextCursor: string | null;
}

const postTypes = [["general", "Post"], ["question", "Question"], ["resource", "Resource"], ["study_update", "Study update"], ["poll", "Poll"], ["invitation", "Study invitation"]] as const;
const feedFilters = [["all", "All"], ["following", "Following"], ["questions", "Questions"], ["resources", "Resources"]] as const;
type FeedFilter = (typeof feedFilters)[number][0];
type PublishingPost = { text: string; postType: PostType; tags: string[]; photo?: string; document?: string };

function matchesView(post: { postType?: PostType; tags?: string[] }, filter: FeedFilter, tag: string) {
  return (filter === "all" || (filter === "questions" && post.postType === "question")
    || (filter === "resources" && post.postType === "resource"))
    && (!tag || post.tags?.some((value) => value.toLowerCase() === tag.toLowerCase()));
}

function uploadPost(body: FormData, onProgress: (progress: number) => void) {
  return new Promise<{ post: Post }>((resolve, reject) => {
    const upload = new XMLHttpRequest();
    upload.open("POST", "/api/feed");
    upload.responseType = "json";
    upload.timeout = 45_000;
    upload.upload.onprogress = (event) => { if (event.lengthComputable) onProgress(Math.round(event.loaded / event.total * 100)); };
    upload.onload = () => {
      if (upload.status >= 200 && upload.status < 300 && upload.response?.post) resolve(upload.response);
      else reject(new ApiError(upload.response?.error?.message || "The upload failed. Try again.", upload.status, upload.response?.error?.code));
    };
    upload.onerror = upload.ontimeout = () => reject(new Error("The upload was interrupted. Try again."));
    upload.send(body);
  });
}

function Composer({ onPost, onPublish }: { onPost: (post: Post) => void; onPublish: (preview?: PublishingPost) => void }) {
  const [text, setText] = useState("");
  const [kind, setKind] = useState<Exclude<PostType, "achievement">>("general");
  const [tags, setTags] = useState("");
  const [resource, setResource] = useState("");
  const [date, setDate] = useState("");
  const [options, setOptions] = useState(["", ""]);
  const [image, setImage] = useState<File>();
  const [document, setDocument] = useState<File>();
  const [progress, setProgress] = useState(0);
  const [preview, setPreview] = useState<string>();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [posted, setPosted] = useState(false);

  useEffect(() => {
    if (!image) return;
    const url = URL.createObjectURL(image);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [image]);

  async function publish(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending || (!text.trim() && !image && !document && !resource.trim())) return;
    setPending(true);
    setError("");
    setPosted(false);
    try {
      const input = {
        text: text.trim(), postType: kind,
        tags: tags.split(",").map((tag) => tag.trim()).filter(Boolean),
        resourceUrl: kind === "resource" ? resource.trim() || undefined : undefined,
        eventAt: kind === "invitation" && date ? new Date(date).toISOString() : undefined,
        options: kind === "poll" ? options.map((option) => option.trim()).filter(Boolean) : [],
      };
      onPublish({ ...input, photo: image ? preview : undefined, document: document?.name });
      let published: { post: Post };
      if (image || document) {
        const body = new FormData();
        body.append("metadata", JSON.stringify(input));
        if (document) body.append("document", document);
        else if (image) body.append("image", image);
        setProgress(0);
        published = await uploadPost(body, setProgress);
      } else published = await request("/api/feed", json("POST", input));
      onPost(published.post);
      setText("");
      setImage(undefined);
      setPreview(undefined);
      setDocument(undefined);
      setResource("");
      setDate("");
      setTags("");
      setOptions(["", ""]);
      setKind("general");
      setPosted(true);
    } catch (error) {
      setError(errorText(error));
    } finally {
      onPublish(undefined);
      setPending(false);
    }
  }

  return (
    <form
      className="moku-panel moku-composer"
      onSubmit={publish}
      id="moku-composer"
    >
      <div className="moku-composer-fields">
        <label>Post type<select className="moku-input" value={kind} disabled={pending} onChange={(event) => {
          setKind(event.currentTarget.value as typeof kind);
          setError("");
          setDocument(undefined);
        }}>{postTypes.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
        <label>Subject tags<input className="moku-input" value={tags} maxLength={164} disabled={pending} placeholder="Calculus, design" onChange={(event) => setTags(event.currentTarget.value)} /></label>
      </div>
      <label className="sr-only" htmlFor="moku-post-text">
        Write a post
      </label>
      <textarea
        name="text"
        rows={3}
        className="moku-input"
        id="moku-post-text"
        value={text}
        onChange={(event) => {
          setText([...event.target.value].slice(0, 1000).join(""));
          setPosted(false);
        }}
        placeholder="What are you working on?"
        disabled={pending}
      />
      {kind === "resource" && <div className="moku-form">
        <label>Resource link<input type="url" className="moku-input" placeholder="https://" value={resource} disabled={pending} onChange={(event) => setResource(event.currentTarget.value)} /></label>
        <div className="moku-inline-actions"><label className="moku-button moku-photo-label"><FileText size={16} aria-hidden="true" />{document?.name ?? "Add PDF"}<input type="file" accept="application/pdf" className="sr-only" disabled={pending} onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = "";
          if (!file) return;
          if (file.type !== "application/pdf" || file.size > 3_000_000) return setError("Choose a PDF smaller than 3 MB.");
          setError("");
          setImage(undefined);
          setPreview(undefined);
          setDocument(file);
        }} /></label>{document && <button className="moku-subtle-link" type="button" disabled={pending} onClick={() => setDocument(undefined)}>Remove PDF</button>}</div>
      </div>}
      {kind === "invitation" && <label className="moku-composer-label">Starts at<input type="datetime-local" className="moku-input" value={date} required disabled={pending} onChange={(event) => setDate(event.currentTarget.value)} /></label>}
      {kind === "poll" && <fieldset className="moku-form" disabled={pending}>
        <legend>Poll options</legend>
        {options.map((option, index) => <label key={index}>Option {index + 1}<input className="moku-input" maxLength={80} value={option} required={index < 2} onChange={(event) => {
          const value = event.currentTarget.value;
          setOptions((previous) => previous.map((item, i) => i === index ? value : item));
        }} /></label>)}
        {options.length < 5 && <button className="moku-subtle-link" type="button" onClick={() => setOptions((previous) => [...previous, ""])}>Add option</button>}
      </fieldset>}
      {preview && image && (
        <div className="moku-composer-image">
          {/* eslint-disable-next-line @next/next/no-img-element -- Local blob preview. */}
          <img
            src={preview}
            alt={`Preview of ${image.name}`}
            width={240}
            height={160}
          />
          <button
            type="button"
            className="moku-icon-button"
            disabled={pending}
            onClick={() => {
              setImage(undefined);
              setPreview(undefined);
            }}
            aria-label="Remove photo"
          >
            <X size={17} />
          </button>
        </div>
      )}
      {error && (
        <p className="moku-error" role="alert">
          {error}
        </p>
      )}
      <div className="moku-composer-actions">
        <label className="moku-button moku-photo-label" hidden={!!document}>
          <ImagePlus size={18} /> {image ? "Change photo" : "Add photo"}
          <input
            type="file"
            accept="image/jpeg,image/png,image/webp"
            className="sr-only"
            disabled={pending}
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = "";
              if (file) {
                setPosted(false);
                const issue = imageError(file);
                setError(issue ?? "");
                if (!issue) setImage(file);
              }
            }}
          />
        </label>
        <button
          className="moku-button moku-button--primary"
          type="submit"
          disabled={pending || (!text.trim() && !image && !document && !resource.trim())}
        >
          {pending ? "Posting…" : "Post"} <ArrowRight size={17} />
        </button>
      </div>
      {pending && (image || document) && <progress value={progress} max={100} aria-label="Upload progress" />}
      <p className="moku-status moku-composer-feedback" role="status">{posted ? "Post shared." : ""}</p>
    </form>
  );
}

export function FeedView({ viewerId, inboxEnabled = false, initialFilter = "all", initialTag = "" }: { viewerId?: string; inboxEnabled?: boolean; initialFilter?: "all" | "questions"; initialTag?: string }) {
  const [items, setItems] = useState<Post[]>();
  const [nextCursor, setNextCursor] = useState<string | null>();
  const [retry, setRetry] = useState(0);
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const [filter, setFilter] = useState<FeedFilter>(initialFilter);
  const [tag, setTag] = useState(initialTag);
  const [newActivity, setNewActivity] = useState(false);
  const [publishing, setPublishing] = useState<PublishingPost>();
  const view = useRef({ filter, tag });
  useEffect(() => { view.current = { filter, tag }; }, [filter, tag]);
  const query = new URLSearchParams({ limit: "15", filter, ...(tag ? { tag } : {}) }).toString();
  useMokuRealtime(viewerId ? "moku:discover" : undefined, (payload) => {
    if ((payload as { authorId?: string } | undefined)?.authorId !== viewerId) setNewActivity(true);
  }, "feed:changed", false);

  useEffect(() => {
    const controller = new AbortController();
    request<PostsPage>(`/api/feed?${query}`, { signal: controller.signal })
      .then((result) => {
        if (controller.signal.aborted) return;
        setItems(result.items);
        setNextCursor(result.nextCursor);
      })
      .catch((error) => {
        if (!controller.signal.aborted) setError(errorText(error));
      });
    return () => controller.abort();
  }, [query, retry]);

  async function more() {
    if (!nextCursor || pending) return;
    setError("");
    setPending(true);
    try {
      const result = await request<PostsPage>(
        `/api/feed?${query}&cursor=${encodeURIComponent(nextCursor)}`,
      );
      setItems((previous) => [
        ...(previous ?? []),
        ...result.items.filter(
          ({ id }) => !previous?.some((post) => post.id === id),
        ),
      ]);
      setNextCursor(result.nextCursor);
    } catch (error) {
      setError(errorText(error));
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="moku-journal">
      <header className="moku-page-head moku-journal-head">
        <h1>The Common Room</h1>
        <button
          className="moku-button moku-feed-compose-link"
          type="button"
          onClick={() => document.getElementById("moku-post-text")?.focus()}
        >
          <Plus size={18} aria-hidden="true" /> New post
        </button>
      </header>
      <section className="moku-feed-navigation" aria-label="Feed filters">
        <div className="moku-feed-tabs">
          {feedFilters.map(([value, label]) => <button key={value} type="button" aria-pressed={filter === value} onClick={() => {
            if (filter === value) return;
            setFilter(value);
            setNextCursor(null);
            setItems(undefined);
            setError("");
          }}>{label}</button>)}
        </div>
        <Link className="moku-subtle-link" href="/focus">Open Focus <ArrowRight size={15} aria-hidden="true" /></Link>
      </section>
      <div className="moku-feed-grid">
        <div className="moku-journal-notes">
          <NotesRow />
        </div>
        <div className="moku-feed-flow">
          <Composer
            onPublish={setPublishing}
            onPost={(post) => {
              if (matchesView(post, view.current.filter, view.current.tag)) setItems((previous) => [
                post,
                ...(previous ?? []).filter(({ id }) => id !== post.id),
              ]);
            }}
          />
          {tag && <button className="moku-button" type="button" onClick={() => { setTag(""); setItems(undefined); setNextCursor(null); }}>{tag} <X size={14} aria-label="Clear tag filter" /></button>}
          {newActivity && <button className="moku-button" type="button" onClick={() => { setNewActivity(false); setRetry((value) => value + 1); }}>Show new posts <ArrowDown size={15} aria-hidden="true" /></button>}
          {publishing && matchesView(publishing, filter, tag) && <article className="moku-panel moku-pending-post" aria-busy="true">
            <strong role="status">Publishing…</strong>
            <p>{publishing.text || publishing.document || "Photo post"}</p>
            {/* eslint-disable-next-line @next/next/no-img-element -- Optimistic browser blob. */}
            {publishing.photo && <img src={publishing.photo} alt="" />}
          </article>}
          {error && (
            <div className="moku-empty">
              <p className="moku-error" role="alert">
                {error}
              </p>
              <button
                type="button"
                className="moku-button"
                onClick={() => {
                  setError("");
                  if (nextCursor) void more();
                  else setRetry(retry + 1);
                }}
              >
                Try again
              </button>
            </div>
          )}
          {!items && !error && (
            <p className="moku-route-loading" role="status">
              Loading the feed…
            </p>
          )}
          {items?.length === 0 && !(publishing && matchesView(publishing, filter, tag)) && (
            <section className="moku-empty">
              <BookOpen size={24} />
              <h2>The feed is quiet.</h2>
              <p>{filter === "following" ? "Follow students from their profiles to see their posts here." : "There are no posts in this view yet."}</p>
            </section>
          )}
          {items?.map((post) => (
            <PostCard
              key={post.id}
              post={post}
              viewerId={viewerId}
              inboxEnabled={inboxEnabled}
              onTag={(next) => { if (next !== tag) { setTag(next); setItems(undefined); setNextCursor(null); } }}
              canDelete={viewerId === post.author.id}
              onVisibilityChange={() => setRetry((value) => value + 1)}
              onUpdate={(updated) =>
                setItems((previous) =>
                  previous?.map((item) =>
                    item.id === updated.id ? updated : item,
                  ),
                )
              }
              onDelete={() =>
                setItems((previous) =>
                  previous?.filter(({ id }) => id !== post.id),
                )
              }
            />
          ))}
          {nextCursor && !error && (
            <button
              type="button"
              className="moku-button moku-more"
              onClick={() => void more()}
              disabled={pending}
            >
              {pending ? "Loading…" : "More posts"} <ArrowDown size={16} />
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

export function PostDetail({
  id,
  viewerId,
  inboxEnabled,
}: {
  id: string;
  viewerId?: string;
  inboxEnabled?: boolean;
}) {
  const [post, setPost] = useState<Post | null>();
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    request<{ post: Post }>(`/api/feed/${encodeURIComponent(id)}`, {
      signal: controller.signal,
    })
      .then((result) => {
        if (!controller.signal.aborted) setPost(result.post);
      })
      .catch((error) => {
        if (controller.signal.aborted) return;
        if (error instanceof ApiError && error.status === 404) setPost(null);
        else setError(errorText(error));
      });
    return () => controller.abort();
  }, [id, retry]);

  return (
    <section className="moku-narrow">
      <Link href="/feed" className="moku-back">
        <ArrowLeft size={15} /> Feed
      </Link>
      <header className="moku-page-head">
        <h1>Post</h1>
      </header>
      {post ? (
        <PostCard
          post={post}
          inboxEnabled={inboxEnabled}
          expanded
          viewerId={viewerId}
          canDelete={viewerId === post.author.id}
          onUpdate={setPost}
          onDelete={() => setPost(null)}
        />
      ) : error ? (
        <div className="moku-empty">
          <p className="moku-error" role="alert">
            {error}
          </p>
          <button
            className="moku-button"
            type="button"
            onClick={() => {
              setError("");
              setRetry(retry + 1);
            }}
          >
            Try again
          </button>
        </div>
      ) : post === null ? (
        <p className="moku-empty">This post is unavailable.</p>
      ) : (
        <p className="moku-empty" role="status">
          Loading post…
        </p>
      )}
    </section>
  );
}

function PostCard({
  post,
  expanded = false,
  viewerId,
  inboxEnabled,
  onTag,
  onVisibilityChange,
  canDelete,
  onUpdate,
  onDelete,
}: {
  post: Post;
  expanded?: boolean;
  viewerId?: string;
  inboxEnabled?: boolean;
  onTag?: (tag: string) => void;
  onVisibilityChange?: () => void;
  canDelete: boolean;
  onUpdate: (post: Post) => void;
  onDelete: () => void;
}) {
  const [hearted, setHearted] = useState(post.hearted);
  const [heartCount, setHeartCount] = useState(post.heartCount);
  const [commentsOpen, setCommentsOpen] = useState(expanded);
  const [commentCount, setCommentCount] = useState(post.commentCount);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(post.text ?? "");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const [optimisticBookmark, setOptimisticBookmark] = useState<boolean>();
  const [optimisticPoll, setOptimisticPoll] = useState<Post["poll"]>();
  const [report, setReport] = useState(false);
  const [reason, setReason] = useState("");
  const bookmarked = optimisticBookmark ?? post.bookmarked ?? false;
  const poll = optimisticPoll ?? post.poll;
  const path = `/api/feed/${encodeURIComponent(post.id)}`;
  const postLink = `/posts/${encodeURIComponent(post.id)}`;

  async function react() {
    if (pending) return;
    setPending(true);
    setError("");
    const next = !hearted;
    const previousCount = heartCount;
    setHearted(next);
    setHeartCount(Math.max(0, heartCount + (next ? 1 : -1)));
    try {
      const result = await request<{ hearted: boolean; heartCount: number }>(
        `${path}/heart`,
        { method: next ? "PUT" : "DELETE" },
      );
      setHearted(result.hearted);
      setHeartCount(result.heartCount);
    } catch (error) {
      setHearted(!next);
      setHeartCount(previousCount);
      setError(errorText(error));
    } finally {
      setPending(false);
    }
  }

  async function postAction(input: Record<string, unknown>, message = "") {
    if (pending) return;
    setPending(true);
    setError("");
    try {
      const result = await request<{ post: Post }>(`${path}/actions`, json("PATCH", input));
      onUpdate(result.post);
      setStatus(message);
      if (input.action === "report") setReport(false);
    } catch (error) {
      setError(errorText(error));
    } finally {
      setPending(false);
      setOptimisticBookmark(undefined);
      setOptimisticPoll(undefined);
    }
  }

  async function restrict(action: "mute" | "block") {
    if (pending || (action === "block" && !window.confirm(`Block ${post.author.displayName}?`))) return;
    setPending(true);
    setError("");
    try {
      await request(`/api/connections/${post.author.id}`, json("PATCH", { action, value: true }));
      onVisibilityChange?.();
      setStatus(action === "block" ? "Member blocked." : "Member muted.");
    } catch (error) { setError(errorText(error)); }
    finally { setPending(false); }
  }

  async function share() {
    setStatus("");
    setError("");
    try {
      const url = new URL(postLink, window.location.origin).href;
      if (navigator.clipboard) {
        await navigator.clipboard.writeText(url);
        setStatus("Post link copied.");
      } else if (navigator.share) await navigator.share({ url });
      else setStatus(url);
    } catch (error) {
      if (!(error instanceof DOMException && error.name === "AbortError"))
        setStatus(new URL(postLink, window.location.origin).href);
    }
  }

  async function remove() {
    if (pending || !window.confirm("Delete this post?")) return;
    setPending(true);
    setError("");
    try {
      await request(path, { method: "DELETE" });
      onDelete();
    } catch (error) {
      setError(errorText(error));
      setPending(false);
    }
  }

  async function saveEdit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = draft.trim();
    if (pending || (!trimmed && !post.imageUrl)) return;
    setPending(true);
    setError("");
    setStatus("");
    try {
      const { post: updated } = await request<{ post: Post }>(
        path,
        json("PATCH", { text: trimmed }),
      );
      onUpdate(updated);
      setEditing(false);
      setStatus("Post updated.");
    } catch (error) {
      setError(errorText(error));
    } finally {
      setPending(false);
    }
  }

  return (
    <article className="moku-panel moku-post" data-post-type={post.postType ?? "general"}>
      <header className="moku-post-header">
        <Link
          href={`/u/${encodeURIComponent(post.author.username)}`}
          className="moku-post-person"
        >
          <PersonAvatar person={post.author} />
          <span>
            <strong>{post.author.displayName}</strong>
            <small>@{post.author.username}</small>
          </span>
        </Link>
        <Link href={postLink} className="moku-post-time">
          <time dateTime={post.createdAt}>
            {formatRelativeTime(post.createdAt)}
          </time>
        </Link>
      </header>
      {post.kind === "study_card" ? (
        <div className="moku-hours-card">
          <div>
            <span className="moku-hours-label"><Timer size={16} aria-hidden="true" /> Focus log</span>
            <strong>{studyDuration(post.studySeconds ?? 0)}</strong>
            <span>
              Focused
              {post.studySessionCount
                ? ` · ${post.studySessionCount} ${post.studySessionCount === 1 ? "session" : "sessions"}`
                : ""}{" "}
              · {post.istDate}
            </span>
            {post.studyLabel && <p>{post.studyLabel}</p>}
          </div>
          {!!post.studySessionCount && (
            <div className="moku-hours-tally" aria-hidden="true">
              {Array.from({ length: Math.min(8, post.studySessionCount) }, (_, index) => <span key={index} />)}
            </div>
          )}
        </div>
      ) : (
        <>
          {editing ? (
            <form className={styles.editForm} onSubmit={saveEdit}>
              <label className="sr-only" htmlFor={`edit-${post.id}`}>
                Edit post text
              </label>
              <textarea
                id={`edit-${post.id}`}
                className="moku-input"
                rows={3}
                value={draft}
                disabled={pending}
                onChange={(event) =>
                  setDraft([...event.target.value].slice(0, 1000).join(""))
                }
                onKeyDown={(event) => {
                  if (event.key === "Escape") {
                    event.preventDefault();
                    setEditing(false);
                    setDraft(post.text ?? "");
                    setError("");
                  }
                }}
              />
              <div className={styles.editActions}>
                <button
                  type="button"
                  className="moku-button"
                  disabled={pending}
                  onClick={() => {
                    setEditing(false);
                    setDraft(post.text ?? "");
                    setError("");
                  }}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="moku-button moku-button--primary"
                  disabled={pending || (!draft.trim() && !post.imageUrl)}
                >
                  {pending ? "Saving…" : "Save"}
                </button>
              </div>
            </form>
          ) : (
            post.text && <p className="moku-post-text">{post.text}</p>
          )}
          {post.imageUrl && (
            <div className="moku-post-image">
              {/* eslint-disable-next-line @next/next/no-img-element -- Authenticated same-origin media. */}
              <img
                src={post.imageUrl}
                alt={`Photo shared by ${post.author.displayName}`}
                width={960}
                height={720}
                loading="lazy"
              />
            </div>
          )}
        </>
      )}
      {post.postType && !["general", "achievement"].includes(post.postType) && <span className="moku-post-kind">{postTypes.find(([value]) => value === post.postType)?.[1]}</span>}
      {(post.resourceUrl || post.documentUrl) && <div className="moku-resource-preview">
        <FileText size={24} aria-hidden="true" />
        <div>
          {post.resourceUrl && <a href={post.resourceUrl} target="_blank" rel="noreferrer" className="moku-subtle-link">Open resource <ArrowRight size={15} aria-hidden="true" /></a>}
          {post.documentUrl && <div className="moku-resource-actions">
            <span>{post.resourceName ?? "Study PDF"}</span>
            <PdfPreview url={post.documentUrl} title={post.resourceName ?? "Study PDF"} />
            <a href={post.documentUrl} className="moku-subtle-link" download>Download PDF <ArrowDown size={15} aria-hidden="true" /></a>
          </div>}
        </div>
      </div>}
      {post.eventAt && <p className="moku-post-event"><CalendarDays size={17} aria-hidden="true" /><time dateTime={post.eventAt}>{new Date(post.eventAt).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })}</time></p>}
      {poll && <div className="moku-poll" role="group" aria-label="Poll choices">
        {poll.options.map((option) => {
          const choice = option.choice;
          const total = poll.options.reduce((sum, item) => sum + item.votes, 0);
          const share = total ? Math.round(option.votes / total * 100) : 0;
          return <button className="moku-poll-option" key={choice} type="button" aria-pressed={choice === poll.choice} disabled={pending} onClick={() => {
            if (choice === poll.choice) return;
            setOptimisticPoll({ choice, options: poll.options.map((item) => ({ ...item, votes: item.votes + Number(item.choice === choice) - Number(item.choice === poll.choice) })) });
            void postAction({ action: "vote", choice });
          }}><span className="moku-poll-bar" aria-hidden="true" style={{ width: `${share}%` }} /><span>{option.label}</span><small>{option.votes} {option.votes === 1 ? "vote" : "votes"}</small></button>;
        })}
      </div>}
      {!!post.tags?.length && <ul className="moku-tags" aria-label="Subject tags">{post.tags.map((tag) => <li key={tag}>{onTag ? <button type="button" onClick={() => onTag(tag)}>{tag}</button> : tag}</li>)}</ul>}
      <div className="moku-post-actions">
        <button
          type="button"
          aria-pressed={hearted}
          aria-label={`${hearted ? "Remove heart" : "Heart post"}, ${heartCount}`}
          disabled={pending}
          onClick={() => void react()}
        >
          <Heart size={19} fill={hearted ? "currentColor" : "none"} />
          <span>{heartCount}</span>
        </button>
        <button
          type="button"
          aria-expanded={commentsOpen}
          aria-label={`Comments, ${commentCount}`}
          onClick={() => setCommentsOpen(!commentsOpen)}
        >
          <MessageCircle size={19} />
          <span>{commentCount}</span>
        </button>
        <button
          type="button"
          aria-label="Copy post link"
          onClick={() => void share()}
        >
          <Share2 size={18} />
        </button>
        <button type="button" aria-label={bookmarked ? "Remove bookmark" : "Bookmark post"} aria-pressed={bookmarked} disabled={pending} onClick={() => {
          setOptimisticBookmark(!bookmarked);
          void postAction({ action: "bookmark", value: !bookmarked }, bookmarked ? "Bookmark removed." : "Saved to Bookshelf.");
        }}><Bookmark size={18} fill={bookmarked ? "currentColor" : "none"} /></button>
        {canDelete && post.kind === "post" && (
          <button
            type="button"
            className={styles.editButton}
            aria-label="Edit post"
            aria-expanded={editing}
            disabled={pending}
            onClick={() => {
              setError("");
              setStatus("");
              setDraft(post.text ?? "");
              setEditing((open) => !open);
            }}
          >
            <Pencil size={17} />
          </button>
        )}
        {canDelete && (
          <button
            type="button"
            className="moku-post-delete"
            aria-label="Delete post"
            disabled={pending}
            onClick={() => void remove()}
          >
            <Trash2 size={17} />
          </button>
        )}
      </div>
      {(!canDelete || inboxEnabled) && <details className="moku-post-more">
        <summary>More actions</summary>
        <div className="moku-inline-actions">
          {inboxEnabled && <Link href={`/inbox?share=${encodeURIComponent(postLink)}`} className="moku-subtle-link">Send in a message</Link>}
          {!canDelete && <>
            <button className="moku-subtle-link" type="button" disabled={pending} onClick={() => void restrict("mute")}>Mute member</button>
            <button className="moku-subtle-link" type="button" disabled={pending} onClick={() => void restrict("block")}>Block member</button>
            <button className="moku-subtle-link" type="button" aria-expanded={report} onClick={() => setReport(!report)}>Report post</button>
          </>}
        </div>
        {report && <form className="moku-form" onSubmit={(event) => { event.preventDefault(); void postAction({ action: "report", reason }, "Report received."); }}>
          <label>Why are you reporting this post?<input className="moku-input" maxLength={500} value={reason} onChange={(event) => setReason(event.currentTarget.value)} required /></label>
          <button type="submit" className="moku-button" disabled={pending || !reason.trim()}>Submit report</button>
        </form>}
      </details>}
      {error && (
        <p className="moku-error" role="alert">
          {error}
        </p>
      )}
      {status && (
        <p className="moku-status" role="status">
          {status}
        </p>
      )}
      {commentsOpen && (
        <Comments
          path={path}
          viewerId={viewerId}
          acceptedAnswerId={post.acceptedAnswerId}
          onAccept={canDelete && post.postType === "question" ? (id) => void postAction({ action: "accept", commentId: id }) : undefined}
          onNew={() => setCommentCount((count) => count + 1)}
          onDelete={() => setCommentCount((count) => Math.max(0, count - 1))}
        />
      )}
    </article>
  );
}

function Comments({
  path,
  viewerId,
  acceptedAnswerId,
  onAccept,
  onNew,
  onDelete,
}: {
  path: string;
  viewerId?: string;
  acceptedAnswerId?: string | null;
  onAccept?: (id: string | null) => void;
  onNew: () => void;
  onDelete: () => void;
}) {
  const [items, setItems] = useState<Comment[]>();
  const [text, setText] = useState("");
  const [parent, setParent] = useState<Comment>();
  const [pending, setPending] = useState(false);
  const [deletingId, setDeletingId] = useState<string>();
  const [savedAnswers, setSavedAnswers] = useState<string[]>([]);
  const [savingAnswer, setSavingAnswer] = useState<string>();
  const [loadingMore, setLoadingMore] = useState(false);
  const [nextCursor, setNextCursor] = useState<string | null>();
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    request<{ items: Comment[]; nextCursor: string | null }>(
      `${path}/comments`,
      { signal: controller.signal },
    )
      .then(({ items, nextCursor }) => {
        if (controller.signal.aborted) return;
        setItems((previous) => [
          ...items,
          ...(previous ?? []).filter(
            ({ id }) => !items.some((item) => item.id === id),
          ),
        ]);
        setNextCursor(nextCursor);
      })
      .catch((error) => {
        if (!controller.signal.aborted) setError(errorText(error));
      });
    return () => controller.abort();
  }, [path, retry]);

  async function add(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending || !text.trim()) return;
    setPending(true);
    setError("");
    try {
      const { comment } = await request<{ comment: Comment }>(
        `${path}/comments`,
        json("POST", { text: text.trim(), parentId: parent?.id }),
      );
      setItems((previous) => [
        comment,
        ...(previous ?? []).filter(({ id }) => id !== comment.id),
      ]);
      setText("");
      setParent(undefined);
      onNew();
    } catch (error) {
      setError(errorText(error));
    } finally {
      setPending(false);
    }
  }

  const loadedIds = new Set(items?.map(({ id }) => id));
  const ordered = items?.filter((item) => !item.parentId || !loadedIds.has(item.parentId)).flatMap((item) => [
    item, ...(items ?? []).filter(({ parentId }) => parentId === item.id).reverse(),
  ]);

  useEffect(() => {
    if (window.location.hash.startsWith("#comment-")) document.getElementById(window.location.hash.slice(1))?.scrollIntoView({ block: "nearest" });
  }, [items]);

  async function removeComment(commentId: string) {
    if (deletingId || !window.confirm("Delete this comment?")) return;
    setDeletingId(commentId);
    setError("");
    try {
      await request(`${path}/comments/${encodeURIComponent(commentId)}`, {
        method: "DELETE",
      });
      setItems((previous) => previous?.filter(({ id }) => id !== commentId));
      onDelete();
    } catch (error) {
      setError(errorText(error));
    } finally {
      setDeletingId(undefined);
    }
  }

  async function more() {
    if (!nextCursor || loadingMore) return;
    setLoadingMore(true);
    setError("");
    try {
      const page = await request<{
        items: Comment[];
        nextCursor: string | null;
      }>(`${path}/comments?cursor=${encodeURIComponent(nextCursor)}`);
      setItems((previous) => [
        ...(previous ?? []),
        ...page.items.filter(
          ({ id }) => !previous?.some((item) => item.id === id),
        ),
      ]);
      setNextCursor(page.nextCursor);
    } catch (error) {
      setError(errorText(error));
    } finally {
      setLoadingMore(false);
    }
  }

  return (
    <section className="moku-comments" aria-label="Comments">
      {error && (
        <p className="moku-error" role="alert">
          {error}{" "}
          {!items && (
            <button
              className="moku-subtle-link"
              type="button"
              onClick={() => {
                setError("");
                setRetry(retry + 1);
              }}
            >
              Try again
            </button>
          )}
        </p>
      )}
      {!items && !error && <p role="status">Loading comments…</p>}
      {items?.length === 0 && <p>Start the conversation.</p>}
      {ordered?.map((comment) => (
        <div className={`moku-comment ${styles.commentRow}`} id={`comment-${comment.id}`} data-reply={!!comment.parentId || undefined} data-accepted={acceptedAnswerId === comment.id || undefined} key={comment.id}>
          <PersonAvatar person={comment.author} size="sm" />
          <p className={styles.commentBody}>
            <Link href={`/u/${encodeURIComponent(comment.author.username)}`}>
              {comment.author.displayName}
            </Link>{" "}
            {comment.text}
            {acceptedAnswerId === comment.id && <span className="moku-answer">Accepted answer</span>}
            {!comment.parentId && <span className="moku-comment-actions">
              <button className="moku-subtle-link" type="button" onClick={() => { setParent(comment); document.getElementById(`comment-${path}`)?.focus(); }}>Reply in thread</button>
              {onAccept && <button className="moku-subtle-link" type="button" onClick={() => onAccept(acceptedAnswerId === comment.id ? null : comment.id)}>{acceptedAnswerId === comment.id ? "Undo acceptance" : "Accept answer"}</button>}
              {acceptedAnswerId === comment.id && <button className="moku-subtle-link" type="button" disabled={!!savingAnswer || savedAnswers.includes(comment.id)} onClick={async () => {
                setSavingAnswer(comment.id);
                setError("");
                try {
                  await request("/api/workspace", json("POST", { action: "entry", kind: "answer", title: `Answer by ${comment.author.displayName}`, answerId: comment.id }));
                  setSavedAnswers((saved) => [...saved, comment.id]);
                } catch (cause) { setError(errorText(cause)); }
                finally { setSavingAnswer(undefined); }
              }}>{savedAnswers.includes(comment.id) ? "Saved to Bookshelf" : savingAnswer === comment.id ? "Saving…" : "Save answer"}</button>}
            </span>}
          </p>
          {viewerId === comment.author.id && (
            <button
              type="button"
              className={styles.commentDelete}
              aria-label="Delete comment"
              disabled={deletingId === comment.id}
              onClick={() => void removeComment(comment.id)}
            >
              <Trash2 size={15} />
            </button>
          )}
        </div>
      ))}
      {nextCursor && (
        <button
          type="button"
          className="moku-subtle-link"
          disabled={loadingMore}
          onClick={() => void more()}
        >
          {loadingMore ? "Loading…" : "More comments"}
        </button>
      )}
      <form onSubmit={add} className="moku-comment-form">
        {parent && <div className="moku-thread-context">Replying to {parent.author.displayName} <button className="moku-subtle-link" type="button" onClick={() => setParent(undefined)}>Cancel</button></div>}
        <label className="sr-only" htmlFor={`comment-${path}`}>
          Write a comment
        </label>
        <input
          className="moku-input"
          id={`comment-${path}`}
          value={text}
          onChange={(event) =>
            setText([...event.target.value].slice(0, 500).join(""))
          }
          placeholder="Add a comment…"
          disabled={pending}
        />
        <button
          type="submit"
          className="moku-button"
          disabled={pending || !text.trim()}
        >
          {pending ? "Posting…" : "Reply"}
        </button>
      </form>
    </section>
  );
}

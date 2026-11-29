"use client";

import { useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  BookOpen,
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
import type { Comment, Post } from "./types";

interface PostsPage {
  items: Post[];
  nextCursor: string | null;
}

function Composer({ onPost }: { onPost: (post: Post) => void }) {
  const [text, setText] = useState("");
  const [image, setImage] = useState<File>();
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
    if (pending || (!text.trim() && !image)) return;
    setPending(true);
    setError("");
    setPosted(false);
    try {
      let init = json("POST", { text: text.trim() });
      if (image) {
        const body = new FormData();
        body.append("text", text.trim());
        body.append("image", image);
        init = { method: "POST", body };
      }
      const { post } = await request<{ post: Post }>("/api/feed", init);
      onPost(post);
      setText("");
      setImage(undefined);
      setPreview(undefined);
      setPosted(true);
    } catch (error) {
      setError(errorText(error));
    } finally {
      setPending(false);
    }
  }

  return (
    <form
      className="moku-panel moku-composer"
      onSubmit={publish}
      id="moku-composer"
    >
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
        <label className="moku-button moku-photo-label">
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
          disabled={pending || (!text.trim() && !image)}
        >
          {pending ? "Posting…" : "Post"} <ArrowRight size={17} />
        </button>
      </div>
      <p className="moku-status moku-composer-feedback" role="status">{posted ? "Post shared." : ""}</p>
    </form>
  );
}

export function FeedView({ viewerId }: { viewerId?: string }) {
  const [items, setItems] = useState<Post[]>();
  const [nextCursor, setNextCursor] = useState<string | null>();
  const [retry, setRetry] = useState(0);
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    request<PostsPage>("/api/feed?limit=15", { signal: controller.signal })
      .then((result) => {
        if (controller.signal.aborted) return;
        setItems((previous) => {
          if (!previous?.length) return result.items;
          const recent = previous.filter(
            (item) => !result.items.some(({ id }) => id === item.id),
          );
          return [...recent, ...result.items];
        });
        setNextCursor(result.nextCursor);
      })
      .catch((error) => {
        if (!controller.signal.aborted) setError(errorText(error));
      });
    return () => controller.abort();
  }, [retry]);

  async function more() {
    if (!nextCursor || pending) return;
    setError("");
    setPending(true);
    try {
      const result = await request<PostsPage>(
        `/api/feed?limit=15&cursor=${encodeURIComponent(nextCursor)}`,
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
        <h1>Study journal</h1>
        <p>Notes, focus blocks, and work in progress.</p>
        <button
          className="moku-button moku-feed-compose-link"
          type="button"
          onClick={() => document.getElementById("moku-post-text")?.focus()}
        >
          <Plus size={18} aria-hidden="true" /> New post
        </button>
      </header>
      <section className="moku-journal-focus" aria-labelledby="journal-focus-title">
        <div className="moku-journal-focus-copy">
          <Timer size={23} aria-hidden="true" />
          <div>
            <h2 id="journal-focus-title">Make time to focus.</h2>
            <p>Start a block or return to your timer.</p>
          </div>
        </div>
        <Link className="moku-button moku-button--primary" href="/focus">
          Open Focus <ArrowRight size={17} aria-hidden="true" />
        </Link>
      </section>
      <div className="moku-feed-grid">
        <div className="moku-journal-notes">
          <NotesRow />
        </div>
        <div className="moku-feed-flow">
          <Composer
            onPost={(post) => {
              setItems((previous) => [
                post,
                ...(previous ?? []).filter(({ id }) => id !== post.id),
              ]);
            }}
          />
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
          {items?.length === 0 && (
            <section className="moku-empty">
              <BookOpen size={24} />
              <h2>The feed is quiet.</h2>
              <p>Share what you’re studying to start the conversation.</p>
            </section>
          )}
          {items?.map((post) => (
            <PostCard
              key={post.id}
              post={post}
              viewerId={viewerId}
              canDelete={viewerId === post.author.id}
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
}: {
  id: string;
  viewerId?: string;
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
  canDelete,
  onUpdate,
  onDelete,
}: {
  post: Post;
  expanded?: boolean;
  viewerId?: string;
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
  const path = `/api/feed/${encodeURIComponent(post.id)}`;
  const postLink = `/posts/${encodeURIComponent(post.id)}`;

  async function react() {
    if (pending) return;
    setPending(true);
    setError("");
    try {
      const result = await request<{ hearted: boolean; heartCount: number }>(
        `${path}/heart`,
        { method: hearted ? "DELETE" : "PUT" },
      );
      setHearted(result.hearted);
      setHeartCount(result.heartCount);
    } catch (error) {
      setError(errorText(error));
    } finally {
      setPending(false);
    }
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
    <article className="moku-panel moku-post">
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
  onNew,
  onDelete,
}: {
  path: string;
  viewerId?: string;
  onNew: () => void;
  onDelete: () => void;
}) {
  const [items, setItems] = useState<Comment[]>();
  const [text, setText] = useState("");
  const [pending, setPending] = useState(false);
  const [deletingId, setDeletingId] = useState<string>();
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
        json("POST", { text: text.trim() }),
      );
      setItems((previous) => [
        comment,
        ...(previous ?? []).filter(({ id }) => id !== comment.id),
      ]);
      setText("");
      onNew();
    } catch (error) {
      setError(errorText(error));
    } finally {
      setPending(false);
    }
  }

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
      {items?.map((comment) => (
        <div className={`moku-comment ${styles.commentRow}`} key={comment.id}>
          <PersonAvatar person={comment.author} size="sm" />
          <p className={styles.commentBody}>
            <Link href={`/u/${encodeURIComponent(comment.author.username)}`}>
              {comment.author.displayName}
            </Link>{" "}
            {comment.text}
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

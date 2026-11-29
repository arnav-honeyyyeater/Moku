"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { ArrowRight, Clock3, NotebookPen, Pencil, Plus } from "lucide-react";
import { errorText, json, request, studyDuration } from "./client";
import { PersonAvatar } from "./person-avatar";
import { useAppProfile } from "./app-shell";
import type { Note } from "./types";

export function NotesRow() {
  const [notes, setNotes] = useState<Note[]>();
  const viewer = useAppProfile();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [error, setError] = useState("");
  const [editError, setEditError] = useState("");
  const [status, setStatus] = useState("");
  const [pending, setPending] = useState(false);
  const [reload, setReload] = useState(0);
  const [now, setNow] = useState(0);
  const trigger = useRef<HTMLButtonElement>(null);
  const form = useRef<HTMLFormElement>(null);
  const restoreFocus = useRef(false);
  const visible = notes?.filter(
    ({ expiresAt }) => !expiresAt || Date.parse(expiresAt) > now,
  );
  const current = visible?.find((note) => note.author.id === viewer?.id);
  const nextExpiry = Math.min(
    ...(visible ?? []).flatMap(({ expiresAt }) =>
      expiresAt ? [Date.parse(expiresAt)] : [],
    ),
  );

  useEffect(() => {
    if (open) {
      form.current?.scrollIntoView?.({ block: "nearest" });
      return;
    }
    if (!restoreFocus.current) return;
    restoreFocus.current = false;
    trigger.current?.focus();
  }, [open]);

  useEffect(() => {
    if (!Number.isFinite(nextExpiry)) return;
    const id = window.setTimeout(
      () => {
        setNow(Date.now());
        setReload((value) => value + 1);
      },
      Math.max(0, nextExpiry - Date.now()),
    );
    return () => window.clearTimeout(id);
  }, [nextExpiry]);

  useEffect(() => {
    const controller = new AbortController();
    let reading = false;
    async function load() {
      if (reading) return;
      reading = true;
      try {
        const { items } = await request<{ items: Note[] }>("/api/notes", {
          signal: controller.signal,
        });
        if (!controller.signal.aborted) {
          setNow(Date.now());
          setNotes(items);
          setError("");
        }
      } catch (error) {
        if (!controller.signal.aborted) setError(errorText(error));
      } finally {
        reading = false;
      }
    }
    void load();
    const recheck = () => {
      if (!document.hidden) void load();
    };
    const id = window.setInterval(recheck, 30_000);
    document.addEventListener("visibilitychange", recheck);
    return () => {
      controller.abort();
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", recheck);
    };
  }, [reload]);

  function closeEditor() {
    restoreFocus.current = true;
    setOpen(false);
  }

  async function edit(method: "PUT" | "DELETE") {
    if (pending) return;
    setPending(true);
    setEditError("");
    setStatus("");
    try {
      if (method === "PUT") {
        const { note } = await request<{ note: Note }>(
          "/api/notes",
          json("PUT", { text: text.trim() || null }),
        );
        setNow(Date.now());
        setNotes((prev) => [
          note,
          ...(prev ?? []).filter((item) => item.author.id !== note.author.id),
        ]);
      } else {
        await request("/api/notes", { method });
        setNotes((prev) =>
          prev?.flatMap((item) => {
            if (item.author.id !== viewer?.id) return [item];
            return item.todaySeconds > 0
              ? [{ ...item, text: null, hasNote: false }]
              : [];
          }),
        );
      }
      closeEditor();
      setStatus(method === "PUT" ? "Note saved." : "Note removed.");
      setReload((value) => value + 1);
    } catch (error) {
      setEditError(errorText(error));
    } finally {
      setPending(false);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void edit("PUT");
  }

  return (
    <section className="moku-notes" aria-labelledby="moku-notes-title">
      <header className="moku-section-head">
        <div>
          <NotebookPen size={18} aria-hidden="true" />
          <h2 id="moku-notes-title">Notes</h2>
        </div>
        <button
          type="button"
          className="moku-subtle-link moku-note-edit"
          aria-expanded={open}
          aria-controls={open ? "moku-note-form" : undefined}
          ref={trigger}
          onClick={() => {
            if (open) return closeEditor();
            setText(current?.text ?? "");
            setEditError("");
            setOpen(true);
          }}
          disabled={!viewer || pending}
        >
          {current?.hasNote ? <Pencil size={16} aria-hidden="true" /> : <Plus size={16} aria-hidden="true" />}
          {current?.hasNote ? "Edit note" : "Add note"}
        </button>
      </header>
      {open && (
        <form
          className="moku-panel moku-note-form"
          id="moku-note-form"
          ref={form}
          onSubmit={submit}
          onKeyDown={(event) => {
            if (event.key !== "Escape" || pending || event.nativeEvent.isComposing) return;
            event.preventDefault();
            closeEditor();
          }}
        >
          <label htmlFor="moku-note-text">Your note</label>
          <p id="moku-note-hint">
            Add a note alongside today’s focus time. It expires after 24 hours.
          </p>
          <input
            className="moku-input"
            id="moku-note-text"
            aria-describedby="moku-note-hint moku-note-count"
            placeholder="Studying for tomorrow’s quiz"
            value={text}
            onChange={(event) =>
              setText([...event.target.value].slice(0, 60).join(""))
            }
            autoFocus
            disabled={pending}
          />
          <div className="moku-note-form-actions">
            <small id="moku-note-count">{[...text].length}/60</small>
            <div className="moku-inline-actions">
              {current?.hasNote && (
                <button
                  className="moku-subtle-link"
                  type="button"
                  onClick={() => void edit("DELETE")}
                  disabled={pending}
                >
                  Remove note
                </button>
              )}
              <button type="button" className="moku-subtle-link" onClick={closeEditor} disabled={pending}>
                Cancel
              </button>
              <button
                type="submit"
                className="moku-button moku-button--primary"
                disabled={pending}
              >
                {pending ? "Saving…" : "Save note"}
              </button>
            </div>
          </div>
          {editError && (
            <p className="moku-error" role="alert">
              {editError}
            </p>
          )}
        </form>
      )}
      {status && (
        <p className="moku-status" role="status">
          {status}
        </p>
      )}
      {error && (
        <p className="moku-error" role="alert">
          {error}{" "}
          <button
            className="moku-subtle-link"
            type="button"
            onClick={() => {
              setError("");
              setReload((value) => value + 1);
            }}
          >
            Retry
          </button>
        </p>
      )}
      {!notes && !error && (
        <p className="moku-muted" role="status">
          Loading notes…
        </p>
      )}
      {visible?.length === 0 && (
        <div className="moku-notes-empty">
          <p>Study time and notes show up here.</p>
          <Link className="moku-subtle-link" href="/focus">
            Open Focus <ArrowRight size={15} />
          </Link>
        </div>
      )}
      {!!visible?.length && (
        <ul className="moku-note-strip" aria-label="Study notes">
          {visible.map((note) => (
            <li key={note.id} className="moku-note-item">
              <Link
                href={
                  note.author.id === viewer?.id
                    ? "/profile"
                    : `/u/${encodeURIComponent(note.author.username)}`
                }
              >
                <PersonAvatar person={note.author} size="sm" />
                <strong>
                  {note.author.id === viewer?.id
                    ? "You"
                    : note.author.displayName}
                </strong>
              </Link>
              <span className="moku-note-hours">
                <Clock3 size={13} /> {studyDuration(note.todaySeconds)} today
              </span>
              {note.text && <p>{note.text}</p>}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

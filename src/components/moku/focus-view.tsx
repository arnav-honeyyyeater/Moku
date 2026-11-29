"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
} from "react";
import Link from "next/link";
import Image from "next/image";
import {
  ArrowRight,
  Clock3,
  Maximize2,
  Minimize2,
  Pause,
  Play,
  Radio,
  Share2,
  Square,
} from "lucide-react";
import {
  ApiError,
  countdown,
  errorText,
  json,
  request,
  studyDuration,
} from "./client";
import { useMokuRealtime } from "./realtime";
import type { Post, StudyMode, StudyState } from "./types";
import "./focus-room.css";

const modes = [
  { value: "25/5", focus: 25, break: 5 },
  { value: "50/10", focus: 50, break: 10 },
] as const;

type Start = {
  action: "start";
  mode: StudyMode;
  topic: string;
  requestId: string;
};
type Change = {
  action: "pause" | "resume" | "end";
  sessionId: string;
  revision: number;
};

export function FocusView({ userId }: { userId?: string }) {
  const [state, setState] = useState<StudyState>();
  const [mode, setMode] = useState<StudyMode>("25/5");
  const [topic, setTopic] = useState("");
  const [error, setError] = useState("");
  const [cardError, setCardError] = useState("");
  const [cardLabel, setCardLabel] = useState("");
  const [pending, setPending] = useState(false);
  const [cardPending, setCardPending] = useState(false);
  const [shared, setShared] = useState<Post>();
  const [clock, setClock] = useState({ local: 0, offset: 0 });
  const [zen, setZen] = useState(false);
  const operation = useRef(0);
  const reading = useRef<AbortController | null>(null);
  const writing = useRef(false);
  const startAttempt = useRef<Start | undefined>(undefined);
  const handledDeadline = useRef<string | null>(null);

  const apply = useCallback((snapshot: StudyState) => {
    const local = Date.now();
    const server = Date.parse(snapshot.serverNow);
    setClock({ local, offset: Number.isFinite(server) ? server - local : 0 });
    setState(snapshot);
  }, []);

  const refresh = useCallback(
    async (showError = false) => {
      if (writing.current || reading.current) return;
      const version = operation.current;
      const controller = new AbortController();
      reading.current = controller;
      try {
        const snapshot = await request<StudyState>("/api/study", {
          signal: controller.signal,
        });
        if (!controller.signal.aborted && version === operation.current) {
          apply(snapshot);
          if (showError) setError("");
        }
      } catch (error) {
        if (
          !controller.signal.aborted &&
          version === operation.current &&
          showError
        )
          setError(errorText(error));
      } finally {
        if (reading.current === controller) reading.current = null;
      }
    },
    [apply],
  );

  useMokuRealtime(
    userId ? `moku:user:${userId}` : undefined,
    () => void refresh(),
  );

  useEffect(() => {
    void refresh(true);
    const recheck = () => {
      if (!document.hidden) void refresh();
    };
    const timer = window.setInterval(recheck, 12_000);
    document.addEventListener("visibilitychange", recheck);
    window.addEventListener("online", recheck);
    return () => {
      reading.current?.abort();
      reading.current = null;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", recheck);
      window.removeEventListener("online", recheck);
    };
  }, [refresh]);

  const session = state?.session;
  const selected =
    modes.find((choice) => choice.value === (session?.mode ?? mode)) ??
    modes[0];
  const deadline = session?.deadlineAt;
  const paused = session?.status === "paused";
  const minutes = session?.phase === "break" ? selected.break : selected.focus;
  const totalMs = minutes * 60_000;
  const delta = deadline
    ? Date.parse(deadline) - (clock.local + clock.offset)
    : 0;
  const remainingMs = session
    ? paused
      ? (session.remainingMs ?? 0)
      : Math.max(0, delta)
    : totalMs;
  const live = Boolean(
    session && !paused && session.phase === "focus" && delta > 0,
  );
  const published = shared?.istDate === state?.istDate ? shared : undefined;
  const phase = !state ? "loading" : paused ? "paused" : session?.phase ?? "ready";
  const elapsed = Math.min(1, Math.max(0, (totalMs - remainingMs) / totalMs));

  useEffect(() => {
    if (!zen) return;
    function exitOnEscape(event: KeyboardEvent) {
      if (event.key === "Escape" && !event.defaultPrevented) setZen(false);
    }
    window.addEventListener("keydown", exitOnEscape);
    return () => window.removeEventListener("keydown", exitOnEscape);
  }, [zen]);

  useEffect(() => {
    if (!deadline) return;
    const timer = window.setInterval(
      () => setClock((previous) => ({ ...previous, local: Date.now() })),
      250,
    );
    return () => window.clearInterval(timer);
  }, [deadline]);

  useEffect(() => {
    if (
      !deadline ||
      delta > 0 ||
      paused ||
      handledDeadline.current === deadline
    )
      return;
    handledDeadline.current = deadline;
    reading.current?.abort();
    reading.current = null;
    void refresh();
  }, [deadline, delta, paused, refresh]);

  async function change(command: Start | Change) {
    if (writing.current) return;
    writing.current = true;
    operation.current += 1;
    reading.current?.abort();
    reading.current = null;
    setPending(true);
    setError("");
    let refreshAfter = false;
    try {
      const snapshot = await request<StudyState>(
        "/api/study",
        json("POST", command),
      );
      apply(snapshot);
      if (command.action === "start") startAttempt.current = undefined;
    } catch (error) {
      refreshAfter = error instanceof ApiError && error.status === 409;
      setError(errorText(error));
    } finally {
      writing.current = false;
      setPending(false);
      if (refreshAfter) void refresh();
    }
  }

  function start(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmedTopic = topic.trim();
    if (
      startAttempt.current?.topic !== trimmedTopic ||
      startAttempt.current?.mode !== mode
    ) {
      startAttempt.current = {
        action: "start",
        mode,
        topic: trimmedTopic,
        requestId: crypto.randomUUID(),
      };
    }
    void change(startAttempt.current);
  }

  function control(action: Change["action"]) {
    if (!session) return;
    void change({ action, sessionId: session.id, revision: session.revision });
  }

  async function share(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (cardPending) return;
    setCardPending(true);
    setCardError("");
    try {
      const label = cardLabel.trim();
      const { post } = await request<{ post: Post }>(
        "/api/study/card",
        json("POST", label ? { label } : {}),
      );
      setShared(post);
      setCardLabel("");
    } catch (error) {
      setCardError(errorText(error));
    } finally {
      setCardPending(false);
    }
  }

  return (
    <div className="moku-focus-page" data-zen={zen || undefined}>
      <header className="moku-page-head">
        <div>
          <h1>Focus room</h1>
          <p>Set aside time for one thing.</p>
        </div>
      </header>
      <div className="moku-focus-grid">
        <section className="moku-timer-panel" aria-label="Focus timer" data-phase={phase}>
          <Image
            src="/quiet-library/evening.webp"
            alt=""
            fill
            priority
            sizes={zen ? "100vw" : "(max-width: 850px) 100vw, 64vw"}
            className="moku-room-photo"
          />
          <div className="moku-timer-top">
            <span>
              <Clock3 size={17} />{" "}
              {session?.phase === "break" ? "Break" : "Focus timer"}
            </span>
            {live && (
              <span className="moku-live">
                <Radio size={14} /> Live
              </span>
            )}
            <button
              type="button"
              className="moku-zen-toggle"
              aria-pressed={zen}
              onClick={() => setZen(!zen)}
            >
              {zen ? <Minimize2 size={16} aria-hidden="true" /> : <Maximize2 size={16} aria-hidden="true" />}
              {zen ? "Exit Zen" : "Zen mode"}
            </button>
          </div>
          <div
            className="moku-timer-dial"
            style={{ "--elapsed": elapsed } as React.CSSProperties}
          >
            <div>
              <span
                className="moku-countdown"
                role="timer"
                aria-label="Time remaining"
                aria-live="off"
              >
                {countdown(remainingMs)}
              </span>
              <span className="moku-phase" role="status">
                {!state
                  ? "Loading timer"
                  : paused
                    ? "Paused"
                    : session?.phase === "break"
                      ? "Rest time"
                      : session
                        ? "Focus time"
                        : "Ready to focus"}
              </span>
              {session?.phase === "break" && !paused && <span className="moku-block-complete">Focus block complete</span>}
            </div>
            <div className="moku-room-progress" aria-hidden="true"><span /></div>
          </div>
          {error && (
            <div className="moku-timer-error" role="alert">
              {error}{" "}
              {!state && (
                <button
                  className="moku-timer-link"
                  onClick={() => void refresh(true)}
                >
                  Try again
                </button>
              )}
            </div>
          )}
          {session ? (
            <div className="moku-timer-active">
              {session.topic && <p>{session.topic}</p>}
              <div className="moku-inline-actions">
                <button
                  type="button"
                  className="moku-button moku-timer-start"
                  disabled={pending}
                  onClick={() => control(paused ? "resume" : "pause")}
                >
                  {paused ? <Play size={18} aria-hidden="true" /> : <Pause size={18} aria-hidden="true" />}{" "}
                  {paused ? "Resume" : "Pause"}
                </button>
                <button
                  type="button"
                  className="moku-button moku-timer-end"
                  disabled={pending}
                  onClick={() => control("end")}
                >
                  <Square size={15} aria-hidden="true" /> End session
                </button>
              </div>
            </div>
          ) : (
            <form className="moku-timer-form" onSubmit={start}>
              <fieldset
                className="moku-mode-choices"
                disabled={!state || pending}
              >
                <legend className="sr-only">Session length</legend>
                {modes.map((choice) => (
                  <label className="moku-mode" key={choice.value}>
                    <input
                      className="sr-only"
                      type="radio"
                      name="study-mode"
                      value={choice.value}
                      checked={mode === choice.value}
                      onChange={() => setMode(choice.value)}
                    />
                    <span>
                      <strong>
                        {choice.focus} / {choice.break}
                      </strong>
                      <small>min focus / break</small>
                    </span>
                  </label>
                ))}
              </fieldset>
              <label htmlFor="moku-topic">
                Study topic <span>Optional</span>
              </label>
              <input
                className="moku-input"
                id="moku-topic"
                maxLength={80}
                placeholder="What are you studying?"
                value={topic}
                onChange={(event) => setTopic(event.target.value)}
                disabled={pending}
              />
              <button
                className="moku-button moku-timer-start"
                type="submit"
                disabled={!state || pending}
              >
                <Play size={17} /> {pending ? "Starting…" : "Start focusing"}
              </button>
            </form>
          )}
        </section>
        <section
          className="moku-panel moku-daily"
          aria-labelledby="daily-title"
        >
          <span className="moku-rail-icon">
            <Clock3 size={21} />
          </span>
          <h2 id="daily-title">Today’s focus</h2>
          <strong className="moku-today-value">
            {state ? studyDuration(state.todaySeconds) : "—"}
          </strong>
          <p>Completed focus time today, in IST.</p>
          {state?.todaySeconds === 0 && (
            <p>Finish a focus block to earn time and share your hours.</p>
          )}
          <form className="moku-form moku-daily-form" onSubmit={share}>
            <label>
              <span>Card label <small className="moku-muted">Optional</small></span>
              <input
                className="moku-input"
                value={cardLabel}
                placeholder={published?.studyLabel || "Exam prep"}
                onChange={(event) =>
                  setCardLabel([...event.target.value].slice(0, 60).join(""))
                }
                disabled={!state || cardPending || state.todaySeconds <= 0}
              />
            </label>
            <button
              type="submit"
              className="moku-button"
              disabled={!state || cardPending || state.todaySeconds <= 0}
            >
              <Share2 size={16} />{" "}
              {cardPending
                ? "Sharing…"
                : published
                  ? "Refresh today’s card"
                  : "Share today’s hours"}
            </button>
            {published && (
              <Link
                className="moku-subtle-link"
                href={`/posts/${encodeURIComponent(published.id)}`}
              >
                View your card <ArrowRight size={16} />
              </Link>
            )}
          </form>
          {cardError && (
            <p className="moku-error" role="alert">
              {cardError}
            </p>
          )}
        </section>
      </div>
    </div>
  );
}

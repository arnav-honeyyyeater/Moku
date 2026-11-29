"use client";

import {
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
  Volume2,
  VolumeX,
} from "lucide-react";
import { studyMinutes, type Subject, type Task } from "@/lib/moku/workspace-types";
import {
  countdown,
  errorText,
  json,
  request,
  studyDuration,
} from "./client";
import { studyModes as modes } from "./study-modes";
import { StudyHistory } from "./study-history";
import { FocusSharing } from "./friend-focus";
import { useStudy } from "./study-provider";
import type { Post, StudyMode } from "./types";
import "./focus-room.css";

type Environment = "daylight" | "evening" | "obsidian";
type FocusChoice = { subjects: Subject[]; tasks: Pick<Task, "id" | "title" | "subject_id">[] };

export function FocusView({ initialMode, initialSubject, initialTask }: { initialMode: StudyMode; initialSubject?: string; initialTask?: string }) {
  const { state, remainingMs: sessionTime, error, pending, refresh, start, control } = useStudy();
  const [mode, setMode] = useState(initialMode);
  const [custom, setCustom] = useState(!modes.some((choice) => choice.value === initialMode));
  const [length, setLength] = useState(String(studyMinutes(initialMode)?.focus ?? 25));
  const [restLength, setRestLength] = useState(String(studyMinutes(initialMode)?.rest ?? 5));
  const [topic, setTopic] = useState<string>();
  const [taskId, setTaskId] = useState(initialTask ?? "");
  const [subjectId, setSubjectId] = useState(initialSubject ?? "");
  const [choices, setChoices] = useState<FocusChoice>();
  const [environment, setEnvironment] = useState<Environment>("evening");
  const [ambient, setAmbient] = useState(false);
  const [ambientError, setAmbientError] = useState(false);
  const audio = useRef<AudioContext | null>(null);
  const [cardError, setCardError] = useState("");
  const [cardLabel, setCardLabel] = useState("");
  const [cardPending, setCardPending] = useState(false);
  const [shared, setShared] = useState<Post>();
  const [zen, setZen] = useState(false);
  const room = useRef<HTMLDivElement>(null);

  const session = state?.session;
  const task = choices?.tasks.find((item) => item.id === taskId);
  const selectedSubject = task?.subject_id ?? subjectId;
  const selectedMode: StudyMode = custom ? `${Number(length)}/${Number(restLength)}` : mode;
  const selected = studyMinutes(session?.mode ?? selectedMode) ?? { focus: 25, rest: 5 };
  const paused = session?.status === "paused";
  const minutes = session?.phase === "break" ? selected.rest : selected.focus;
  const totalMs = minutes * 60_000;
  const remainingMs = session ? sessionTime : totalMs;
  const live = Boolean(
    session && !paused && session.phase === "focus" && remainingMs > 0,
  );
  const published = shared?.istDate === state?.istDate ? shared : undefined;
  const phase = !state ? "loading" : paused ? "paused" : session?.phase ?? "ready";
  const elapsed = Math.min(1, Math.max(0, (totalMs - remainingMs) / totalMs));

  useEffect(() => {
    const controller = new AbortController();
    request<FocusChoice>("/api/workspace?view=focus", { signal: controller.signal })
      .then(setChoices).catch(() => {});
    return () => controller.abort();
  }, []);

  useEffect(() => () => {
    if (audio.current) void audio.current.close();
  }, []);

  useEffect(() => {
    let wasFullscreen = false;
    const element = room.current;
    function syncFullscreen() {
      if (document.fullscreenElement === element) {
        wasFullscreen = true;
      } else if (wasFullscreen) {
        wasFullscreen = false;
        setZen(false);
      }
    }
    document.addEventListener("fullscreenchange", syncFullscreen);
    return () => {
      document.removeEventListener("fullscreenchange", syncFullscreen);
      if (document.fullscreenElement === element && element) void document.exitFullscreen().catch(() => {});
    };
  }, []);

  function leaveZen() {
    setZen(false);
    if (room.current && document.fullscreenElement === room.current) void document.exitFullscreen().catch(() => {});
  }

  useEffect(() => {
    if (!zen) return;
    function exitOnEscape(event: KeyboardEvent) {
      if (event.key === "Escape" && !event.defaultPrevented) leaveZen();
    }
    window.addEventListener("keydown", exitOnEscape);
    return () => window.removeEventListener("keydown", exitOnEscape);
  }, [zen]);

  function toggleZen() {
    if (zen) {
      leaveZen();
      return;
    }
    setZen(true);
    void room.current?.requestFullscreen?.().catch(() => {});
  }

  function begin(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!studyMinutes(selectedMode)) return;
    start(selectedMode, topic ?? task?.title ?? "", {
      subjectId: choices?.subjects.some((item) => item.id === selectedSubject) ? selectedSubject : undefined,
      taskId: task?.id,
    });
  }

  async function toggleAmbient() {
    setAmbientError(false);
    if (audio.current) {
      const context = audio.current;
      audio.current = null;
      setAmbient(false);
      await context.close();
      return;
    }
    try {
      const context = new AudioContext();
      audio.current = context;
      const buffer = context.createBuffer(1, context.sampleRate * 4, context.sampleRate);
      const samples = buffer.getChannelData(0);
      let previous = 0;
      for (let i = 0; i < samples.length; i++) {
        previous = (previous + (Math.random() * 2 - 1) * .025) / 1.025;
        samples[i] = previous * 2 * Math.min(1, i / 512, (samples.length - i - 1) / 512);
      }
      const sound = context.createBufferSource();
      sound.buffer = buffer;
      sound.loop = true;
      const gain = context.createGain();
      gain.gain.value = .24;
      sound.connect(gain).connect(context.destination);
      sound.start();
      await context.resume();
      if (audio.current === context) setAmbient(true);
    } catch {
      if (audio.current) void audio.current.close();
      audio.current = null;
      setAmbientError(true);
    }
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
    <div ref={room} className="moku-focus-page" data-zen={zen || undefined}>
      <header className="moku-page-head">
        <div>
          <h1>Focus room</h1>
          <p>Set aside time for one thing.</p>
        </div>
        <FocusSharing />
      </header>
      <div className="moku-focus-grid">
        <section className="moku-timer-panel" aria-label="Focus timer" data-phase={phase} data-environment={environment}>
          {environment !== "obsidian" && <Image
            src={environment === "daylight" ? "/quiet-library/daylight.webp" : "/quiet-library/evening.webp"}
            alt=""
            fill
            priority
            sizes={zen ? "100vw" : "(max-width: 850px) 100vw, 64vw"}
            className="moku-room-photo"
          />}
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
              onClick={toggleZen}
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
              {session?.phase === "break" && !paused && <span className="moku-block-complete">Focus block complete <Link href={`/progress?session=${session.id}#session-reflection`}>Reflect on this session</Link></span>}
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
          {session?.tableId ? (
            <div className="moku-timer-active"><p>{session.topic}</p><Link className="moku-button moku-timer-end" href={`/library?table=${session.tableId}`}>Open your study table <ArrowRight size={16} /></Link></div>
          ) : session ? (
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
            <form className="moku-timer-form" onSubmit={begin}>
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
                      checked={!custom && mode === choice.value}
                      onChange={() => { setMode(choice.value); setCustom(false); }}
                    />
                    <span>
                      <strong>
                        {choice.focus} / {choice.break}
                      </strong>
                      <small>min focus / break</small>
                    </span>
                  </label>
                ))}
                <label className="moku-mode"><input className="sr-only" type="radio" name="study-mode" checked={custom} onChange={() => setCustom(true)} /><span><strong>Custom</strong><small>Set your pace</small></span></label>
              </fieldset>
              {custom && <div className="moku-focus-fields">
                <label>Focus minutes<input className="moku-input" type="number" min={5} max={120} required value={length} onChange={(event) => setLength(event.currentTarget.value)} /></label>
                <label>Break minutes<input className="moku-input" type="number" min={1} max={30} required value={restLength} onChange={(event) => setRestLength(event.currentTarget.value)} /></label>
              </div>}
              <label htmlFor="moku-topic">
                Study topic <span>Optional</span>
              </label>
              <input
                className="moku-input"
                id="moku-topic"
                maxLength={80}
                placeholder="What are you studying?"
                value={topic ?? task?.title ?? ""}
                onChange={(event) => setTopic(event.target.value)}
                disabled={pending}
              />
              {choices && (choices.subjects.length > 0 || choices.tasks.length > 0) && <div className="moku-focus-fields">
                <label>Subject<select className="moku-input" value={selectedSubject} onChange={(event) => { setSubjectId(event.currentTarget.value); setTaskId(""); }}>
                  <option value="">Independent study</option>{choices.subjects.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
                </select></label>
                <label>Task<select className="moku-input" value={task?.id ?? ""} onChange={(event) => { setTaskId(event.currentTarget.value); setTopic(undefined); }}>
                  <option value="">No task</option>{choices.tasks.filter((item) => !selectedSubject || item.subject_id === selectedSubject || item.id === taskId).map((item) => <option key={item.id} value={item.id}>{item.title}</option>)}
                </select></label>
              </div>}
              <button
                className="moku-button moku-timer-start"
                type="submit"
                disabled={!state || pending}
              >
                <Play size={17} /> {pending ? "Starting…" : "Start focusing"}
              </button>
            </form>
          )}
          <div className="moku-environment">
            <label>Environment<select className="moku-input" value={environment} onChange={(event) => setEnvironment(event.currentTarget.value as Environment)}>
              <option value="daylight">Daylight</option><option value="evening">Rainy evening</option><option value="obsidian">Obsidian</option>
            </select></label>
            <button type="button" className="moku-zen-toggle" aria-pressed={ambient} onClick={() => void toggleAmbient()}>{ambient ? <Volume2 size={16} /> : <VolumeX size={16} />} Ambient sound</button>
          </div>
          {ambientError && <p className="moku-timer-error" role="status">Ambient sound is unavailable on this device.</p>}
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
          <StudyHistory day={state?.istDate} todaySeconds={state?.todaySeconds} />
        </section>
      </div>
    </div>
  );
}

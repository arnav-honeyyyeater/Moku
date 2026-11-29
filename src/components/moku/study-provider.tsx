"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { ApiError, errorText, json, request } from "./client";
import { useMokuRealtime } from "./realtime";
import type { StudyMode, StudyState } from "./types";

type FocusLinks = { subjectId?: string; taskId?: string };
type Start = FocusLinks & { action: "start"; mode: StudyMode; topic: string; requestId: string };
type Control = { action: "pause" | "resume" | "end"; sessionId: string; revision: number };

const StudyContext = createContext<{
  state?: StudyState;
  remainingMs: number;
  pending: boolean;
  error: string;
  refresh: (showError?: boolean) => Promise<void>;
  start: (mode: StudyMode, topic: string, links?: FocusLinks) => void;
  control: (action: Control["action"]) => void;
} | null>(null);

export function useStudy() {
  const context = useContext(StudyContext);
  if (!context) throw new Error("The study room requires an authenticated session provider.");
  return context;
}

export function StudyProvider({ userId, children }: { userId: string; children: ReactNode }) {
  const [state, setState] = useState<StudyState>();
  const [clock, setClock] = useState({ local: 0, offset: 0 });
  const [loadError, setLoadError] = useState("");
  const [commandError, setCommandError] = useState("");
  const [pending, setPending] = useState(false);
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
    setLoadError("");
  }, []);

  const refresh = useCallback(async (showError = false) => {
    if (writing.current || reading.current) return;
    const version = operation.current;
    const controller = new AbortController();
    reading.current = controller;
    try {
      const snapshot = await request<StudyState>("/api/study", { signal: controller.signal });
      if (!controller.signal.aborted && version === operation.current) apply(snapshot);
    } catch (error) {
      if (showError && !controller.signal.aborted && version === operation.current) setLoadError(errorText(error));
    } finally {
      if (reading.current === controller) reading.current = null;
    }
  }, [apply]);

  useMokuRealtime("moku:user:" + userId, () => void refresh());

  useEffect(() => {
    void refresh(true);
    const recheck = () => {
      if (!document.hidden) void refresh();
    };
    document.addEventListener("visibilitychange", recheck);
    window.addEventListener("online", recheck);
    return () => {
      reading.current?.abort();
      reading.current = null;
      document.removeEventListener("visibilitychange", recheck);
      window.removeEventListener("online", recheck);
    };
  }, [refresh]);

  const session = state?.session;
  const active = Boolean(session);
  const deadline = session?.deadlineAt;
  const paused = session?.status === "paused";
  const delta = deadline ? Date.parse(deadline) - (clock.local + clock.offset) : 0;
  const remainingMs = paused ? session?.remainingMs ?? 0 : Math.max(0, delta);

  useEffect(() => {
    const timer = window.setInterval(() => {
      if (!document.hidden) void refresh();
    }, active ? 12_000 : 60_000);
    return () => window.clearInterval(timer);
  }, [active, refresh]);

  useEffect(() => {
    if (!deadline || paused) return;
    const timer = window.setInterval(() => {
      setClock((previous) => ({ ...previous, local: Date.now() }));
    }, 250);
    return () => window.clearInterval(timer);
  }, [deadline, paused]);

  useEffect(() => {
    if (!deadline || delta > 0 || paused || handledDeadline.current === deadline) return;
    handledDeadline.current = deadline;
    reading.current?.abort();
    reading.current = null;
    void refresh();
  }, [deadline, delta, paused, refresh]);

  async function change(command: Start | Control) {
    if (writing.current) return;
    writing.current = true;
    operation.current += 1;
    reading.current?.abort();
    reading.current = null;
    setPending(true);
    setCommandError("");
    let recover = false;
    try {
      const snapshot = await request<StudyState>("/api/study", json("POST", command));
      apply(snapshot);
      if (command.action === "start") startAttempt.current = undefined;
    } catch (error) {
      recover = error instanceof ApiError && error.status === 409;
      setCommandError(errorText(error));
    } finally {
      writing.current = false;
      setPending(false);
      if (recover) void refresh();
    }
  }

  function start(mode: StudyMode, topic: string, links: FocusLinks = {}) {
    const trimmed = topic.trim();
    const attempt = startAttempt.current;
    if (!attempt || attempt.topic !== trimmed || attempt.mode !== mode || attempt.subjectId !== links.subjectId || attempt.taskId !== links.taskId) {
      startAttempt.current = { action: "start", mode, topic: trimmed, requestId: crypto.randomUUID(), ...links };
    }
    void change(startAttempt.current!);
  }

  function control(action: Control["action"]) {
    if (session) void change({ action, sessionId: session.id, revision: session.revision });
  }

  return (
    <StudyContext.Provider value={{ state, remainingMs, pending, error: commandError || loadError, refresh, start, control }}>
      {children}
    </StudyContext.Provider>
  );
}

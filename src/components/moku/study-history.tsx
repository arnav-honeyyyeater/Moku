"use client";

import { useEffect, useState } from "react";
import { errorText, request, studyDuration } from "./client";

interface StudyHistory {
  days: { date: string; seconds: number; sessions: number }[];
  recent: { date: string; topic: string; seconds: number }[];
}

const weekday = new Intl.DateTimeFormat("en-IN", { timeZone: "UTC", weekday: "short" });
const dateLabel = new Intl.DateTimeFormat("en-IN", { timeZone: "UTC", day: "numeric", month: "short" });

function formatDate(date: string, format: Intl.DateTimeFormat) {
  return format.format(new Date(date + "T00:00:00Z"));
}

export function StudyHistory({ day, todaySeconds }: { day?: string; todaySeconds?: number }) {
  const [open, setOpen] = useState(false);
  const [data, setData] = useState<StudyHistory>();
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    if (!open || !day) return;
    const controller = new AbortController();
    void request<StudyHistory>("/api/study/history", { signal: controller.signal })
      .then((result) => {
        if (controller.signal.aborted) return;
        setData(result);
        setError("");
      })
      .catch((failure) => {
        if (!controller.signal.aborted) setError(errorText(failure));
      });
    return () => controller.abort();
  }, [open, day, todaySeconds, retry]);

  const ceiling = Math.max(1, ...(data?.days.map(({ seconds }) => seconds) ?? []));
  const completed = data?.days.reduce((sum, entry) => sum + entry.sessions, 0) ?? 0;
  return (
    <details className="moku-study-history" onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary>Past seven days</summary>
      {error ? (
        <>
          <p className="moku-error" role="alert">{error}</p>
          <button className="moku-subtle-link" type="button" onClick={() => { setError(""); setRetry((count) => count + 1); }}>
            Try again
          </button>
        </>
      ) : !data ? (
        <p className="moku-muted" role="status">Loading your study history…</p>
      ) : (
        <>
          <p className="moku-muted">
            {completed === 0 ? "Your completed focus blocks will appear here." : completed + (completed === 1 ? " completed focus block" : " completed focus blocks")}
          </p>
          <ul className="moku-history-chart" aria-label="Completed focus time by day, IST">
            {data.days.map(({ date, seconds, sessions }) => (
              <li key={date}>
                <span className="moku-history-track" aria-hidden="true">
                  <span style={{ height: (seconds / ceiling) * 100 + "%" }} />
                </span>
                <span aria-hidden="true">{formatDate(date, weekday)}</span>
                <span className="sr-only">{formatDate(date, dateLabel)} · {studyDuration(seconds)} · {sessions} {sessions === 1 ? "block" : "blocks"}</span>
              </li>
            ))}
          </ul>
          {data.recent.length > 0 && (
            <ul className="moku-history-topics" aria-label="Recent completed focus blocks">
              {data.recent.map(({ date, topic, seconds }, index) => (
                <li key={date + "-" + index}>
                  <strong>{topic}</strong>
                  <span>{formatDate(date, dateLabel)} · {studyDuration(seconds)}</span>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </details>
  );
}

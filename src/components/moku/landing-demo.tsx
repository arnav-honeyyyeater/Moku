"use client";

import { useEffect, useState } from "react";
import Image from "next/image";
import { BookOpen, Pause, Play, Radio, RotateCcw } from "lucide-react";
import { countdown } from "./client";
import styles from "@/app/landing.module.css";

const minuteMs = 60_000;

export function LandingDemo() {
  const [remaining, setRemaining] = useState(minuteMs);
  const [deadline, setDeadline] = useState<number | null>(null);
  const running = deadline !== null && remaining > 0;
  const completed = remaining === 0;

  useEffect(() => {
    if (deadline === null) return;
    const tick = () => {
      const next = Math.max(0, deadline - Date.now());
      setRemaining(next);
      if (!next) setDeadline(null);
    };
    const timer = window.setInterval(tick, 200);
    document.addEventListener("visibilitychange", tick);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [deadline]);

  function toggle() {
    if (deadline !== null) {
      setRemaining(Math.max(0, deadline - Date.now()));
      setDeadline(null);
    } else {
      const duration = remaining || minuteMs;
      setRemaining(duration);
      setDeadline(Date.now() + duration);
    }
  }

  function reset() {
    setDeadline(null);
    setRemaining(minuteMs);
  }

  const status = completed ? "Sample complete" : running ? "Focusing" : remaining < minuteMs ? "Paused" : "Ready";

  return (
    <>
      <section className={styles.experience} id="try-focus" aria-labelledby="try-focus-title" data-library-reveal>
        <div className={styles.editorial}>
          <h2 id="try-focus-title">One thing<br /><em>at a time.</em></h2>
          <p>Start with a one-minute sample. In Moku, choose a 25- or 50-minute focus block and take your break when the work is done.</p>
        </div>
        <div className={styles.demo}>
          <Image
            className={styles.demoImage}
            src="/quiet-library/evening.webp"
            fill
            sizes="(max-width: 760px) 96vw, 55vw"
            alt=""
          />
          <div className={styles.demoContent}>
            <p className={styles.demoLabel}>Local timer demo</p>
            <p className={styles.demoTime} role="timer" aria-label="Sample time remaining" aria-live="off">{countdown(remaining)}</p>
            <p className={styles.demoStatus} role="status">{status}</p>
            <div className={styles.demoActions}>
              <button type="button" className={styles.demoPrimary} onClick={toggle}>
                {running ? <Pause size={17} aria-hidden="true" /> : <Play size={17} aria-hidden="true" />}
                {running ? "Pause demo" : completed ? "Start again" : remaining === minuteMs ? "Start demo" : "Resume demo"}
              </button>
              <button type="button" className={styles.demoReset} aria-label="Reset demo" onClick={reset} disabled={remaining === minuteMs && !running}>
                <RotateCcw size={19} aria-hidden="true" />
              </button>
            </div>
          </div>
        </div>
      </section>

      <section className={styles.together} aria-labelledby="together-title" data-library-reveal>
        <div className={styles.editorial}>
          <h2 id="together-title">Together,<br /><em>in the quiet.</em></h2>
          <p>In Discover, see who’s in a focus block, what they chose to share, and how much time remains.</p>
        </div>
        <dl className={styles.readingList}>
          <div>
            <dt><Radio size={20} aria-hidden="true" /> Studying now</dt>
            <dd>Active focus blocks appear first, with the topic and time remaining.</dd>
          </div>
          <div>
            <dt><BookOpen size={20} aria-hidden="true" /> Recently studied</dt>
            <dd>Find people by name or study tags after their focus sessions end.</dd>
          </div>
        </dl>
      </section>

      <section className={styles.progress} aria-labelledby="progress-title" data-library-reveal>
        <div className={styles.editorial}>
          <h2 id="progress-title">Keep a record.</h2>
          <p>Completed blocks count toward your day. Share the total as a study card or add a short Note for the people studying alongside you.</p>
        </div>
        <div className={styles.progressSlip}>
          <span>Your demo progress</span>
          <strong>{completed ? "1 minute" : "0 minutes"}</strong>
          <progress value={Math.floor((minuteMs - remaining) / 1000)} max={60} aria-label="Demo elapsed time" />
          <p role="status">{completed ? "You finished the sample block." : "Complete the sample timer to record a minute."}</p>
        </div>
      </section>
    </>
  );
}

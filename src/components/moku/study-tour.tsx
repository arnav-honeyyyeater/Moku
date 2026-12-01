"use client";

import { useEffect, useId, useRef, useState, type Ref } from "react";
import Link from "next/link";
import { ArrowLeft, ArrowRight, BookOpen, Bookmark, Check, Compass, House, Inbox, MessageCircle, Timer, UsersRound } from "lucide-react";
import { studyModes } from "./study-modes";
import type { StudyMode } from "./types";
import styles from "./study-tour.module.css";

const stops = [
  {
    id: "desk", label: "My Desk", href: "/desk", icon: House,
    title: "Plan your study day.",
    description: "My Desk brings your tasks, deadlines, and focus goals together in one private workspace.",
    actions: [
      "Set due dates and check off tasks as you finish.",
      "Use Subjects to organize related tasks, notes, and PDFs.",
    ],
  },
  {
    id: "focus", label: "Focus", href: "/focus", icon: Timer,
    title: "Make time for one thing.",
    description: "Set a timer for the work in front of you. When the block ends, Moku offers a break.",
    actions: [
      "Keep your timer running as you move around Moku.",
      "Review your study time and goals in Progress.",
    ],
  },
  {
    id: "library", label: "Library", href: "/library", icon: Compass,
    title: "Find people to study with.",
    description: "See when friends are sharing their focus time, or join a study table and use a shared timer.",
    actions: [
      "Find study partners by subject in Discover.",
      "Create a table or accept an invite in Notifications.",
    ],
  },
  {
    id: "feed", label: "Feed", href: "/feed", icon: BookOpen,
    title: "Help each other learn.",
    description: "Ask a question, share a useful resource, or post an update about what you studied.",
    actions: [
      "Reply to a classmate or vote in a poll.",
      "Save posts you want to revisit in Bookshelf.",
    ],
  },
  {
    id: "inbox", label: "Messages", href: "/inbox", icon: Inbox,
    title: "Talk one to one.",
    description: "Find a classmate, send a message request, and continue the conversation in an encrypted chat.",
    actions: [
      "Set up a recovery phrase to open chats on another device.",
      "Accept message requests from people you want to chat with.",
    ],
  },
] as const;

type Stop = (typeof stops)[number];

function TourExample({ stop, mode }: { stop: Stop; mode?: StudyMode }) {
  const Icon = stop.icon;
  const preset = studyModes.find(({ value }) => value === mode) ?? studyModes[0];

  return (
    <div className={styles.example} aria-hidden="true">
      <div className={styles.examplePaper}>
        <div className={styles.exampleHeader}>
          <Icon size={16} /> {stop.label}
          <span>Example</span>
        </div>
        {stop.id === "desk" && (
          <ul className={styles.exampleTasks}>
            <li><span className={styles.exampleCheck}><Check size={13} /></span> Read the lecture notes</li>
            <li><span className={styles.exampleCheck} /> Review practice problems</li>
          </ul>
        )}
        {stop.id === "focus" && (
          <div className={styles.exampleTimer}>
            <strong>{preset.focus}:00</strong>
            <span>{preset.break} min break</span>
          </div>
        )}
        {stop.id === "library" && (
          <div className={styles.exampleTable}>
            <UsersRound size={20} />
            <div><strong>Calculus study table</strong><small>Practice the chain rule</small></div>
            <span>2 / 4</span>
          </div>
        )}
        {stop.id === "feed" && (
          <div className={styles.examplePost}>
            <small>Question</small>
            <strong>When do we use the chain rule?</strong>
            <div><span><MessageCircle size={13} /> Reply</span><span><Bookmark size={13} /> Save</span></div>
          </div>
        )}
        {stop.id === "inbox" && (
          <div className={styles.exampleMessages}>
            <span>Studying for the quiz today?</span>
            <span>Yes! Meet in the Library?</span>
          </div>
        )}
      </div>
    </div>
  );
}

export function StudyTour({ inboxEnabled, headingRef, onboarding }: {
  inboxEnabled: boolean;
  headingRef?: Ref<HTMLHeadingElement>;
  onboarding?: {
    mode: StudyMode;
    stop?: string;
    busy: boolean;
    saving: boolean;
    error?: string;
    onStopChange: (stop: Stop["id"]) => void;
    onBack: () => void;
    onFinish: () => void;
  };
}) {
  const [selected, setSelected] = useState<Stop["id"]>("desk");
  const panelId = useId();
  const stopHeading = useRef<HTMLHeadingElement>(null);
  const focusStop = useRef(false);
  const visible = stops.filter(({ id }) => id !== "inbox" || inboxEnabled);
  const index = Math.max(0, visible.findIndex(({ id }) => id === (onboarding ? onboarding.stop : selected)));
  const current = visible[index];
  const previous = visible[index - 1];
  const next = visible[index + 1];
  const busy = onboarding?.busy ?? false;

  useEffect(() => {
    if (!focusStop.current) return;
    focusStop.current = false;
    stopHeading.current?.focus();
  }, [current.id]);

  function showStop(stop: Stop) {
    if (stop.id === current.id) return;
    focusStop.current = true;
    if (onboarding) onboarding.onStopChange(stop.id);
    else setSelected(stop.id);
  }

  return (
    <section className={styles.tour} aria-labelledby={`${panelId}-heading`}>
      <header className={styles.heading}>
        <h1 id={`${panelId}-heading`} ref={headingRef} tabIndex={onboarding ? -1 : undefined}>
          {onboarding ? "Welcome to Moku." : "Moku tour"}
        </h1>
        <p>Choose a feature to see where it fits into your study day.</p>
      </header>
      <div className={styles.card}>
        <nav aria-label="Tour features">
          <ul className={styles.stops}>
            {visible.map((stop) => (
              <li key={stop.id}>
                <button
                  type="button"
                  className={styles.stop}
                  aria-current={stop.id === current.id ? "step" : undefined}
                  aria-controls={panelId}
                  disabled={busy}
                  onClick={() => showStop(stop)}
                >
                  <stop.icon size={16} aria-hidden="true" /> {stop.label}
                </button>
              </li>
            ))}
          </ul>
        </nav>
        <section id={panelId} className={styles.panel} aria-labelledby={`${panelId}-title`}>
          <div className={styles.copy}>
            <h2 id={`${panelId}-title`} ref={stopHeading} tabIndex={-1}>{current.title}</h2>
            <p>{current.description}</p>
            <ul className={styles.actions}>
              {current.actions.map((action) => (
                <li key={action}><Check size={16} aria-hidden="true" /> <span>{action}</span></li>
              ))}
            </ul>
          </div>
          <TourExample stop={current} mode={onboarding?.mode} />
        </section>
        {onboarding?.error && <p className={`moku-error ${styles.error}`} role="alert">{onboarding.error}</p>}
        <footer className={styles.footer}>
          {onboarding ? next && (
            <button type="button" className="moku-subtle-link" onClick={onboarding.onFinish} disabled={busy}>
              {onboarding.saving ? "Saving…" : "Skip tour"}
            </button>
          ) : (
            <Link className="moku-subtle-link" href={current.href}>Open {current.label} <ArrowRight size={15} aria-hidden="true" /></Link>
          )}
          <div className={styles.controls}>
            {(previous || onboarding) && (
              <button
                type="button"
                className="moku-subtle-link"
                disabled={busy}
                onClick={previous ? () => showStop(previous) : onboarding?.onBack}
              >
                <ArrowLeft size={16} aria-hidden="true" /> Back
              </button>
            )}
            {next ? (
              <button type="button" className="moku-button moku-button--primary" onClick={() => showStop(next)} disabled={busy}>
                Next <ArrowRight size={16} aria-hidden="true" />
              </button>
            ) : onboarding ? (
              <button type="button" className="moku-button moku-button--primary" onClick={onboarding.onFinish} disabled={busy}>
                {onboarding.saving ? "Saving…" : "Go to Focus"} <ArrowRight size={16} aria-hidden="true" />
              </button>
            ) : (
              <Link className="moku-button moku-button--primary" href="/settings">Back to Settings</Link>
            )}
          </div>
        </footer>
      </div>
      {onboarding && <p className={styles.resume}>You can open this tour again from Settings.</p>}
    </section>
  );
}

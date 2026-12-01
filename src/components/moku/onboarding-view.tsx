"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { ArrowLeft, ArrowRight } from "lucide-react";
import { AuthFrame } from "./auth-frame";
import { AvatarPicker } from "./avatar-picker";
import { ApiError, errorText, json, request } from "./client";
import { studyModes } from "./study-modes";
import { StudyTour } from "./study-tour";
import type { StudyMode } from "./types";
import styles from "./onboarding-view.module.css";

const steps = [
  {
    label: "Profile",
    title: "Make it yours.",
    description: "Choose a name classmates will recognize and a username they can search for.",
  },
  {
    label: "Study tags",
    title: "What are you studying?",
    description: "Add study tags to help classmates find you by subject in Discover.",
  },
  {
    label: "Timer",
    title: "Choose your first block.",
    description: "Choose a focus and break length for your first session. You can change it in Focus.",
  },
] as const;

const progressLabels = [...steps.map(({ label }) => label), "Tour"];

type Step = 0 | 1 | 2 | 3;
type Draft = {
  step: Step;
  displayName: string;
  username: string;
  subjects: string;
  mode: StudyMode;
  tourStop?: string;
};

const emptyDraft: Draft = { step: 0, displayName: "", username: "", subjects: "", mode: "25/5" };

function restoreDraft(key: string): Draft {
  try {
    const saved = JSON.parse(localStorage.getItem(key) ?? "null") as Partial<Draft> | null;
    if (!saved || typeof saved.displayName !== "string" || typeof saved.username !== "string") return emptyDraft;
    const validProfile = Boolean(saved.displayName.trim()) && /^[a-z0-9_]{3,24}$/.test(saved.username.trim());
    return {
      displayName: saved.displayName.slice(0, 60),
      username: saved.username.slice(0, 24),
      subjects: typeof saved.subjects === "string" ? saved.subjects.slice(0, 274) : "",
      mode: saved.mode === "50/10" ? "50/10" : "25/5",
      step: validProfile && (saved.step === 1 || saved.step === 2 || saved.step === 3) ? saved.step : 0,
      tourStop: typeof saved.tourStop === "string" ? saved.tourStop : undefined,
    };
  } catch {
    return emptyDraft;
  }
}

function subjectsFrom(text: string) {
  const subjects = new Map<string, string>();
  for (const value of text.split(",")) {
    const label = value.trim().replace(/\s+/g, " ");
    if (label && !subjects.has(label.toLowerCase())) subjects.set(label.toLowerCase(), label);
  }
  return [...subjects.values()];
}

export function OnboardingView({ userId, inboxEnabled }: { userId: string; inboxEnabled: boolean }) {
  const router = useRouter();
  const key = "moku:onboarding:" + userId;
  const [draft, setDraft] = useState(emptyDraft);
  const [ready, setReady] = useState(false);
  const [pending, setPending] = useState<"save" | "signOut">();
  const [signOutError, setSignOutError] = useState("");
  const [photo, setPhoto] = useState<File>();
  const [photoRetry, setPhotoRetry] = useState<string>();
  const [error, setError] = useState<{ message: string; field?: "displayName" | "username" | "subjects" }>();
  const title = useRef<HTMLHeadingElement>(null);
  const username = useRef<HTMLInputElement>(null);
  const displayName = useRef<HTMLInputElement>(null);
  const subjects = useRef<HTMLInputElement>(null);
  const focusHeading = useRef(false);
  const { step } = draft;
  const busy = pending !== undefined;

  useEffect(() => {
    setDraft(restoreDraft(key));
    setReady(true);
  }, [key]);

  useEffect(() => {
    if (error?.field) {
      focusHeading.current = false;
      const field = { username, displayName, subjects }[error.field];
      field.current?.focus();
    } else if (focusHeading.current) {
      focusHeading.current = false;
      title.current?.focus();
    }
  }, [step, error, photoRetry]);

  function update(patch: Partial<Draft>) {
    const next = { ...draft, ...patch };
    setDraft(next);
    try {
      localStorage.setItem(key, JSON.stringify(next));
    } catch {
      // The form still works with storage disabled.
    }
  }

  function goTo(next: Step) {
    focusHeading.current = true;
    setError(undefined);
    update({ step: next });
  }

  function enterFocus() {
    router.replace("/focus?mode=" + encodeURIComponent(draft.mode));
    router.refresh();
  }

  async function signOut() {
    if (busy) return;
    setPending("signOut");
    setSignOutError("");
    try {
      await request("/api/auth/logout", json("POST", {}));
      router.replace("/auth/login");
      router.refresh();
    } catch (failure) {
      setSignOutError(errorText(failure));
      setPending(undefined);
    }
  }

  async function uploadPhoto() {
    if (!photo) return;
    const body = new FormData();
    body.append("image", photo);
    await request("/api/profile/avatar", { method: "POST", body });
  }

  function collectStudyTags() {
    const tags = subjectsFrom(draft.subjects);
    if (tags.length <= 8 && tags.every((tag) => [...tag].length <= 32)) return tags;
    goTo(1);
    setError({ message: "Add up to 8 subjects with 32 characters or fewer each.", field: "subjects" });
  }

  async function finish() {
    if (!ready || busy) return;
    const studyTags = collectStudyTags();
    if (!studyTags) return;
    setPending("save");
    setError(undefined);
    try {
      await request("/api/profile", json("PATCH", {
        displayName: draft.displayName.trim(),
        username: draft.username.trim(),
        studyTags,
      }));
    } catch (failure) {
      if (failure instanceof ApiError && failure.code === "USERNAME_TAKEN") {
        goTo(0);
        setError({ message: "That username is taken. Choose another.", field: "username" });
      } else {
        setError({ message: errorText(failure) });
      }
      setPending(undefined);
      return;
    }
    try { localStorage.removeItem(key); } catch { /* Storage is optional. */ }
    await finishPhoto();
  }

  async function finishPhoto() {
    setPending("save");
    try {
      await uploadPhoto();
      enterFocus();
    } catch (failure) {
      focusHeading.current = true;
      setPhotoRetry(errorText(failure));
      setPending(undefined);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!ready || busy) return;
    if (step === 0) {
      if (!draft.displayName.trim()) {
        setError({ message: "Enter a display name.", field: "displayName" });
        return;
      }
      if (!/^[a-z0-9_]{3,24}$/.test(draft.username.trim())) {
        setError({ message: "Use 3–24 letters, numbers or underscores.", field: "username" });
        return;
      }
      goTo(1);
      return;
    }
    if (step === 1) {
      if (collectStudyTags()) goTo(2);
    } else if (step === 2) {
      goTo(3);
    }
  }

  const signOutAction = (
    <button type="button" className="moku-subtle-link" disabled={busy} onClick={() => void signOut()}>
      {pending === "signOut" ? "Signing out…" : "Sign out"}
    </button>
  );

  if (step === 3 && !photoRetry) {
    return (
      <AuthFrame wide footerAction={signOutAction}>
        <StudyTour
          inboxEnabled={inboxEnabled}
          headingRef={title}
          onboarding={{
            mode: draft.mode,
            stop: draft.tourStop,
            busy,
            saving: pending === "save",
            error: error?.message || signOutError,
            onStopChange: (tourStop) => update({ tourStop }),
            onBack: () => goTo(2),
            onFinish: () => void finish(),
          }}
        />
      </AuthFrame>
    );
  }

  const copy = steps[step === 3 ? 2 : step];

  return (
    <AuthFrame footerAction={signOutAction}>
      <section className={"moku-auth-panel " + styles.onboarding} aria-labelledby="profile-title">
        {photoRetry ? (
          <>
            <h1 id="profile-title" ref={title} tabIndex={-1}>Your profile is ready.</h1>
            <p>You can enter the Focus room or try uploading your photo again.</p>
            <p className="moku-error" role="alert">{photoRetry}</p>
            <div className={styles.actions}>
              <button className="moku-button" type="button" disabled={busy} onClick={() => void finishPhoto()}>
                {pending === "save" ? "Uploading…" : "Retry photo"}
              </button>
              <button className="moku-button moku-button--primary" type="button" disabled={busy} onClick={enterFocus}>
                Go to Focus <ArrowRight size={16} aria-hidden="true" />
              </button>
            </div>
          </>
        ) : (
          <>
            <ol className={styles.steps} aria-label="Profile setup progress">
              {progressLabels.map((label, index) => (
                <li key={label} aria-current={index === step ? "step" : undefined} data-complete={index < step || undefined}>
                  {label}
                </li>
              ))}
            </ol>
            <h1 id="profile-title" ref={title} tabIndex={-1}>{copy.title}</h1>
            <p>{copy.description}</p>
            <form className="moku-form" onSubmit={submit} aria-busy={busy || !ready}>
              {step === 0 && (
                <>
                  <label>
                    Display name
                    <input
                      ref={displayName}
                      className="moku-input"
                      name="displayName"
                      autoComplete="nickname"
                      maxLength={60}
                      required
                      value={draft.displayName}
                      aria-invalid={error?.field === "displayName" || undefined}
                      aria-describedby={error?.field === "displayName" ? "onboarding-error" : undefined}
                      onChange={(event) => { setError(undefined); update({ displayName: event.target.value }); }}
                    />
                  </label>
                  <label>
                    Username
                    <input
                      ref={username}
                      className="moku-input"
                      name="username"
                      autoComplete="username"
                      autoCapitalize="none"
                      spellCheck={false}
                      maxLength={24}
                      required
                      value={draft.username}
                      aria-invalid={error?.field === "username" || undefined}
                      aria-describedby={error?.field === "username" ? "onboarding-error username-hint" : "username-hint"}
                      onChange={(event) => { setError(undefined); update({ username: event.target.value.toLowerCase() }); }}
                    />
                    <span id="username-hint" className="moku-field-hint">3–24 letters, numbers or underscores.</span>
                  </label>
                  <div className={styles.photo}>
                    <AvatarPicker label={photo ? "Change photo" : "Add a photo"} onPick={setPhoto} />
                    <span className="moku-field-hint">{photo ? "Crop ready" : "Optional"}</span>
                    {photo && (
                      <button className="moku-subtle-link" type="button" onClick={() => setPhoto(undefined)}>
                        Remove
                      </button>
                    )}
                  </div>
                </>
              )}
              {step === 1 && (
                <label>
                  Study tags <span className="sr-only">(optional)</span>
                  <input
                    ref={subjects}
                    className="moku-input"
                    name="studyTags"
                    value={draft.subjects}
                    maxLength={274}
                    placeholder="Calculus, Literature, Biology"
                    aria-invalid={error?.field === "subjects" || undefined}
                    aria-describedby={error?.field === "subjects" ? "onboarding-error subjects-hint" : "subjects-hint"}
                    onChange={(event) => { setError(undefined); update({ subjects: event.target.value }); }}
                  />
                  <span className="moku-field-hint" id="subjects-hint">Optional. Add up to 8 subjects, separated by commas.</span>
                </label>
              )}
              {step === 2 && (
                <fieldset className={styles.choices} disabled={busy}>
                  <legend className="sr-only">First focus session length</legend>
                  {studyModes.map(({ value, focus, break: rest }) => (
                    <label className={styles.choice} key={value}>
                      <input
                        className="sr-only"
                        type="radio"
                        name="first-focus"
                        value={value}
                        checked={draft.mode === value}
                        onChange={() => update({ mode: value })}
                      />
                      <span><strong>{focus} min</strong><small>{rest} min break</small></span>
                    </label>
                  ))}
                </fieldset>
              )}
              {error && <p className="moku-error" role="alert" id="onboarding-error">{error.message}</p>}
              <div className={styles.actions}>
                {step > 0 && (
                  <button className="moku-subtle-link" type="button" disabled={busy} onClick={() => goTo(step === 2 ? 1 : 0)}>
                    <ArrowLeft size={16} aria-hidden="true" /> Back
                  </button>
                )}
                <button className="moku-button moku-button--primary" type="submit" disabled={!ready || busy}>
                  {step === 2 ? "See the tour" : "Continue"}
                  <ArrowRight size={16} aria-hidden="true" />
                </button>
              </div>
            </form>
          </>
        )}
        {signOutError && <p className="moku-error" role="alert">{signOutError}</p>}
      </section>
    </AuthFrame>
  );
}

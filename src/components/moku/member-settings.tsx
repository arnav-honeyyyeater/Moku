"use client";

import { useEffect, useState, type FormEvent } from "react";
import { errorText, json, request } from "./client";
import type { Profile } from "./types";

type Preferences = { directoryVisible: boolean; notifySocial: boolean; quietFocus: boolean };
type MemberSettings = { preferences: Preferences; restrictions: { kind: "block" | "mute"; profile: Profile }[] };
const labels = {
  directoryVisible: "Appear in the student directory",
  notifySocial: "Notify me about follows, replies and reactions",
  quietFocus: "Hide notification badges while I’m focusing",
};

export function MemberSettingsForm() {
  const [settings, setSettings] = useState<MemberSettings>();
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const [pending, setPending] = useState(false);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    request<MemberSettings>("/api/settings", { signal: controller.signal })
      .then((result) => { if (!controller.signal.aborted) setSettings(result); })
      .catch((cause) => { if (!controller.signal.aborted) setError(errorText(cause)); });
    return () => controller.abort();
  }, [revision]);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending || !settings) return;
    setPending(true);
    setError("");
    setStatus("");
    try {
      await request("/api/settings", json("PATCH", settings.preferences));
      window.dispatchEvent(new Event("moku:notifications-read"));
      setStatus("Preferences saved.");
    } catch (cause) { setError(errorText(cause)); }
    finally { setPending(false); }
  }

  async function remove(id: string, kind: "block" | "mute") {
    setPending(true);
    setError("");
    try {
      await request(`/api/connections/${id}`, json("PATCH", { action: kind, value: false }));
      setRevision((value) => value + 1);
    } catch (cause) { setError(errorText(cause)); }
    finally { setPending(false); }
  }

  return <>
    <section className="moku-settings-section" aria-labelledby="member-preferences-title">
      <h2 id="member-preferences-title">Privacy and notifications</h2>
      {!settings && !error && <p className="moku-preferences-loading moku-muted" role="status">Loading preferences…</p>}
      {settings && <form className="moku-preference-form" onSubmit={save}>
        {(Object.keys(labels) as (keyof Preferences)[]).map((key) => <label key={key}>
          <input type="checkbox" checked={settings.preferences[key]} disabled={pending} onChange={(event) => {
            const checked = event.currentTarget.checked;
            setSettings({ ...settings, preferences: { ...settings.preferences, [key]: checked } });
            setStatus("");
          }} />{labels[key]}
        </label>)}
        <button type="submit" className="moku-button moku-button--primary" disabled={pending}>Save preferences</button>
      </form>}
      {error && <p className="moku-error" role="alert">{error} {!settings && <button type="button" className="moku-subtle-link" onClick={() => { setError(""); setRevision((value) => value + 1); }}>Try again</button>}</p>}
      {status && <p className="moku-status" role="status">{status}</p>}
    </section>
    {!!settings?.restrictions.length && <section className="moku-settings-section" aria-labelledby="restricted-members-title">
      <h2 id="restricted-members-title">Muted and blocked members</h2>
      <ul className="moku-restricted-list">{settings.restrictions.map(({ profile, kind }) => <li key={`${profile.id}:${kind}`}>
        <span><strong>{profile.displayName}</strong> @{profile.username}</span>
        <button type="button" className="moku-button" disabled={pending} onClick={() => void remove(profile.id, kind)}>{kind === "block" ? "Unblock" : "Unmute"}</button>
      </li>)}</ul>
    </section>}
  </>;
}

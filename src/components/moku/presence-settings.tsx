"use client";

import { useEffect, useState } from "react";
import { statusLabels, type Presence } from "@/lib/moku/library-types";
import { errorText, json, request } from "./client";

const kinds = ["available", "looking", "subject", "dnd", "away"] as const;

export function PresenceSettings() {
  const [settings, setSettings] = useState<Presence>();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    request<Presence>("/api/library/presence", { signal: controller.signal }).then(setSettings).catch((cause) => {
      if (!controller.signal.aborted) setError(errorText(cause));
    });
    return () => controller.abort();
  }, []);

  function update(changes: Partial<Presence>) {
    setSaved(false);
    setSettings((current) => current && { ...current, ...changes });
  }

  return <section className="moku-settings-section" aria-labelledby="presence-settings-title">
    <h2 id="presence-settings-title">Living status</h2>
    {settings && <form className="moku-form" onSubmit={async (event) => {
      event.preventDefault();
      setPending(true);
      setError("");
      setSaved(false);
      try {
        setSettings(await request<Presence>("/api/library/presence", json("POST", settings)));
        setSaved(true);
      } catch (cause) { setError(errorText(cause)); }
      finally { setPending(false); }
    }}>
      <label>Who can see my status<select className="moku-input" value={settings.audience} onChange={(event) => update({ audience: event.currentTarget.value as Presence["audience"] })}>
        <option value="private">Only me</option><option value="connections">Mutual follows</option><option value="campus">All signed-in students</option>
      </select></label>
      <label>Set a status<select className="moku-input" value={settings.kind ?? ""} onChange={(event) => update({ kind: (event.currentTarget.value || null) as Presence["kind"] })}>
        <option value="">Use my focus timer</option>{kinds.map((kind) => <option key={kind} value={kind}>{kind === "subject" ? "Studying a subject" : statusLabels[kind]}</option>)}
      </select></label>
      {settings.kind === "subject" && <label>Status subject<input className="moku-input" value={settings.subject ?? ""} maxLength={48} required onChange={(event) => update({ subject: event.currentTarget.value || null })} /></label>}
      <label className="moku-work-checkbox"><input type="checkbox" checked={settings.shareSubject} disabled={settings.audience === "private"} onChange={(event) => update({ shareSubject: event.currentTarget.checked })} /> Share my current study subject</label>
      <label className="moku-work-checkbox"><input type="checkbox" checked={settings.shareTimer} disabled={settings.audience === "private"} onChange={(event) => update({ shareTimer: event.currentTarget.checked })} /> Share my remaining time</label>
      <p className="moku-muted">Manual statuses clear after 45 minutes. Focus and break status follow your timer.</p>
      <button type="submit" className="moku-button moku-button--primary" disabled={pending}>Save living status</button>
    </form>}
    {!settings && !error && <p className="moku-presence-loading moku-muted" role="status">Loading status settings…</p>}
    {saved && <p className="moku-status" role="status">Living status saved.</p>}
    {error && <p className="moku-error" role="alert">{error}</p>}
  </section>;
}

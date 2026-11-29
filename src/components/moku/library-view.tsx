"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowRight, BookOpen, Plus, Timer, UsersRound } from "lucide-react";
import { statusLabels, studyTableDate, type Library, type StudyTable } from "@/lib/moku/library-types";
import { useAppProfile } from "./app-shell";
import { countdown, errorText, json, request, studyDuration } from "./client";
import { DiscoverView } from "./discover-view";
import { PersonAvatar } from "./person-avatar";
import { useMokuRealtime } from "./realtime";
import { FriendFocus } from "./friend-focus";
import { useStudy } from "./study-provider";

const tablePath = (id: string) => `/library?table=${id}#study-table`;
const accessLabels = { campus: "Campus", connections: "Mutual follows", invite: "Invite only" };
const phaseLabels = { waiting: "Between rounds", focus: "Focus round", break: "Break" };

function TableConnections({ presenceKey }: { presenceKey: string }) {
  const [connections, setConnections] = useState<number>();
  useMokuRealtime(`moku:table:${presenceKey}`, (value) => {
    if (typeof value === "number") setConnections(value);
  }, "sync", false, true);
  return connections === undefined ? null : <p className="moku-muted">{connections} live {connections === 1 ? "connection" : "connections"}</p>;
}

function TableDetails({ table, clockOffset, pending, update, inboxEnabled }: {
  table: StudyTable; clockOffset: number; pending: boolean;
  update: (command: Record<string, unknown>) => Promise<{ recipient?: string } | null>;
  inboxEnabled: boolean;
}) {
  const [username, setUsername] = useState("");
  const [invited, setInvited] = useState("");
  const [mode, setMode] = useState("25/5");
  const [now, setNow] = useState(0);
  const round = useRef<{ id: string; mode: string } | undefined>(undefined);
  useEffect(() => {
    if (!table.deadlineAt && !table.scheduledAt) return;
    const refresh = () => setNow(Date.now() + clockOffset);
    const start = window.setTimeout(refresh, 0);
    const interval = window.setInterval(refresh, 1000);
    return () => { window.clearTimeout(start); window.clearInterval(interval); };
  }, [table.deadlineAt, table.scheduledAt, clockOffset]);
  const early = !!table.scheduledAt && !table.lastRound && Date.parse(table.scheduledAt) - now > 300_000;

  async function invite(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const response = await update({ action: "invite", tableId: table.id, username: username.replace(/^@/, "") });
    if (response?.recipient) {
      setInvited(response.recipient);
      setUsername("");
    }
  }

  return <section id="study-table" className="moku-table-detail" aria-label="Selected study table">
    <header className="moku-work-heading"><div><h3>{table.title}</h3><p>{table.subject} · {accessLabels[table.visibility]} · {table.seats}/{table.capacity} seats</p></div>
      {table.joined && <button type="button" className="moku-button" disabled={pending} onClick={() => {
        if (!table.isHost || window.confirm("Close this study table for everyone?")) void update({ action: "leave", tableId: table.id });
      }}>{table.isHost ? "Close table" : "Leave table"}</button>}
    </header>
    <p>{table.objective}</p>
    {table.scheduledAt && !table.lastRound && <p>Planned for <time dateTime={table.scheduledAt}>{studyTableDate(table.scheduledAt)} IST</time>.</p>}
    <p className="moku-table-phase"><Timer size={17} aria-hidden="true" /> {phaseLabels[table.phase]}
      {table.deadlineAt && now > 0 && <strong role="timer" aria-label="Table time remaining">{countdown(Date.parse(table.deadlineAt) - now)}</strong>}
    </p>
    {table.joined ? <>
      <ul className="moku-table-members" aria-label="Table participants">{table.members.map(({ profile, activity }) =>
        <li key={profile.id}><Link href={`/u/${profile.username}`}><PersonAvatar person={profile} size="sm" /><span>{profile.displayName}</span></Link>
          {profile.id === table.host.id && <small>Host</small>}
          {activity && <small>{statusLabels[activity.status]}{activity.subject ? ` · ${activity.subject}` : ""}</small>}
        </li>
      )}</ul>
      {table.presenceKey && <TableConnections presenceKey={table.presenceKey} key={table.presenceKey} />}
      <p>Your completed focus at this table <strong>{studyDuration(table.mySeconds)}</strong></p>
      {table.isHost && <>
        <div className="moku-inline-actions moku-round-controls">
          <label>Round length<select className="moku-input" value={mode} onChange={(event) => setMode(event.currentTarget.value)} disabled={table.phase !== "waiting" || pending}>
            <option value="25/5">25 min focus / 5 min break</option><option value="50/10">50 min focus / 10 min break</option><option value="10/2">10 min focus / 2 min break</option>
          </select></label>
          <button type="button" className="moku-button moku-button--primary" disabled={pending || table.phase !== "waiting" || table.seats < 2 || early} onClick={async () => {
            if (!round.current || round.current.mode !== mode) round.current = { id: crypto.randomUUID(), mode };
            if (await update({ action: "start", tableId: table.id, mode, requestId: round.current.id })) round.current = undefined;
          }}>Start together</button>
        </div>
        {table.seats < 2 && <p className="moku-muted">Start together when a second student joins.</p>}
        {early && table.seats >= 2 && <p className="moku-muted">Start up to five minutes before the scheduled time.</p>}
        <form className="moku-table-invite" onSubmit={invite}>
          <label>Invite by username<input className="moku-input" placeholder="@username" autoCapitalize="none" required minLength={3} maxLength={25} value={username} onChange={(event) => setUsername(event.currentTarget.value)} /></label>
          <button type="submit" className="moku-button" disabled={pending}>Send invitation</button>
        </form>
        <p className="moku-muted">Invite students who follow you back.</p>
        {invited && <p role="status">Invitation sent to @{invited}. {inboxEnabled && <Link className="moku-subtle-link" href={`/inbox?to=${invited}&share=${encodeURIComponent(`/library?table=${table.id}`)}`}>Share in Messages <ArrowRight size={14} aria-hidden="true" /></Link>}</p>}
      </>}
    </> : <div className="moku-inline-actions">
      <button type="button" className="moku-button moku-button--primary" disabled={pending || table.phase !== "waiting" || table.seats >= table.capacity} onClick={() => void update({ action: "join", tableId: table.id })}>Join table</button>
      {table.invited && <button type="button" className="moku-subtle-link" disabled={pending} onClick={() => void update({ action: "decline", tableId: table.id })}>Decline invitation</button>}
    </div>}
  </section>;
}

type Draft = { title: string; subject: string; objective: string; visibility: StudyTable["visibility"]; capacity: number; tableId: string; scheduled: string };

export function LibraryView({ selected, inboxEnabled }: { selected?: string; inboxEnabled: boolean }) {
  const viewer = useAppProfile();
  const { refresh: refreshStudy, state } = useStudy();
  const router = useRouter();
  const [data, setData] = useState<Library>();
  const [loadingError, setLoadingError] = useState("");
  const [actionError, setActionError] = useState("");
  const [version, setVersion] = useState(0);
  const [pending, setPending] = useState(false);
  const [clockOffset, setClockOffset] = useState(0);
  const [draft, setDraft] = useState<Draft>();
  const invalidate = useCallback(() => setVersion((current) => current + 1), []);
  useMokuRealtime(viewer ? `moku:user:${viewer.id}` : undefined, invalidate, "table:changed");
  useMokuRealtime("moku:discover", invalidate, "library:changed", false);

  useEffect(() => {
    let controller: AbortController | undefined;
    async function refresh() {
      if (document.hidden) return;
      controller?.abort();
      const requestController = new AbortController();
      controller = requestController;
      try {
        const latest = await request<Library>(selected ? `/api/library?table=${selected}` : "/api/library", { signal: requestController.signal });
        if (requestController.signal.aborted) return;
        setData(latest);
        setClockOffset(Date.parse(latest.serverNow) - Date.now());
        setLoadingError("");
      } catch (cause) {
        if (!requestController.signal.aborted) setLoadingError(errorText(cause));
      }
    }
    void refresh();
    const interval = window.setInterval(() => void refresh(), 6500);
    window.addEventListener("online", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      controller?.abort();
      window.clearInterval(interval);
      window.removeEventListener("online", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [selected, version]);

  const visible = selected ? data?.table?.id === selected ? data.table : data?.tables.find(({ id }) => id === selected)
    : data?.tables.find(({ id }) => id === data.activeId);
  const sessionTable = state?.session?.tableId;
  const joinedTable = data?.activeId || sessionTable;
  const joinedAccessible = !!data?.tables.some(({ id }) => id === joinedTable);
  const deadline = visible?.deadlineAt;
  useEffect(() => {
    if (!deadline) return;
    const timer = window.setTimeout(() => { invalidate(); void refreshStudy(); }, Math.max(500, Date.parse(deadline) - (Date.now() + clockOffset) + 750));
    return () => window.clearTimeout(timer);
  }, [deadline, clockOffset, invalidate, refreshStudy]);

  async function update(command: Record<string, unknown>) {
    if (pending) return null;
    setPending(true);
    setActionError("");
    try {
      const result = await request<{ table?: StudyTable; recipient?: string; left?: boolean; declined?: boolean }>("/api/library", json("POST", command));
      if (result.left || result.declined) router.replace("/library", { scroll: false });
      if (command.action === "create" && result.table) router.push(tablePath(result.table.id));
      invalidate();
      if (command.action === "start" || command.action === "leave") void refreshStudy();
      return result;
    } catch (cause) {
      setActionError(errorText(cause));
      invalidate();
      return null;
    } finally { setPending(false); }
  }

  return <div className="moku-library moku-living-library">
    <header className="moku-library-hero">
      <Image src="/quiet-library/daylight.webp" alt="" fill priority sizes="(max-width: 750px) 100vw, 980px" />
      <span className="moku-library-seal" lang="ja" aria-hidden="true">黙</span>
      <div><h1>The Living Library</h1><p>Find a study partner or set a place and time to focus together.</p>
        <Link className="moku-subtle-link" href="/settings#presence-settings-title">Set your living status <ArrowRight size={16} aria-hidden="true" /></Link></div>
    </header>
    <FriendFocus />

    <section className="moku-work-section moku-tables" aria-labelledby="study-tables-title">
      <header className="moku-work-heading"><h2 id="study-tables-title">Study tables</h2>
        <button className="moku-button" type="button" disabled={!data || !!data.activeId || pending} onClick={() => setDraft({ title: "", subject: "", objective: "", visibility: "invite", capacity: 2, tableId: crypto.randomUUID(), scheduled: "" })}><Plus size={17} aria-hidden="true" /> Create table</button></header>
      {(actionError || loadingError) && <p role="alert" className="moku-error">{actionError || loadingError}</p>}
      {loadingError && <button className="moku-subtle-link" type="button" onClick={invalidate}>Try again</button>}
      {!data && !loadingError && <p role="status" className="moku-muted">Loading study tables…</p>}
      {draft && <form className="moku-form moku-work-editor" onSubmit={async (event) => {
        event.preventDefault();
        const { scheduled, ...table } = draft;
        if (await update({ action: "create", ...table, scheduledAt: scheduled ? new Date(scheduled).toISOString() : null })) setDraft(undefined);
      }}>
        <div className="moku-work-fields"><label>Table name<input className="moku-input" required maxLength={56} value={draft.title} onChange={(event) => setDraft({ ...draft, title: event.currentTarget.value })} /></label>
          <label>Subject<input className="moku-input" required maxLength={32} value={draft.subject} onChange={(event) => setDraft({ ...draft, subject: event.currentTarget.value })} /></label></div>
        <label>Study objective<input className="moku-input" required maxLength={80} value={draft.objective} onChange={(event) => setDraft({ ...draft, objective: event.currentTarget.value })} /></label>
        <div className="moku-work-fields"><label>Who can join<select className="moku-input" value={draft.visibility} onChange={(event) => setDraft({ ...draft, visibility: event.currentTarget.value as Draft["visibility"] })}>
          <option value="invite">Invite only</option><option value="connections">Mutual follows</option><option value="campus">All signed-in students</option>
        </select></label><label>Seats<input className="moku-input" type="number" min={2} max={8} required value={draft.capacity || ""} onChange={(event) => setDraft({ ...draft, capacity: Number(event.currentTarget.value) })} /></label></div>
        <label>Planned start in your local time<input className="moku-input" type="datetime-local" value={draft.scheduled} onChange={(event) => setDraft({ ...draft, scheduled: event.currentTarget.value })} /></label>
        <div className="moku-inline-actions"><button type="submit" className="moku-button moku-button--primary" disabled={pending}>Open table</button><button type="button" className="moku-subtle-link" onClick={() => setDraft(undefined)}>Cancel</button></div>
      </form>}
      {visible && <TableDetails key={visible.id} table={visible} pending={pending} clockOffset={clockOffset} update={update} inboxEnabled={inboxEnabled} />}
      {data && selected && !visible && <p id="study-table" className="moku-muted">This table is unavailable or the invitation has expired.</p>}
      {joinedTable && joinedTable !== visible?.id && (joinedAccessible
        ? <Link href={tablePath(joinedTable)} className="moku-subtle-link">Return to your table</Link>
        : <button type="button" className="moku-button" disabled={pending} onClick={() => void update({ action: "leave", tableId: joinedTable })}>Leave your current study table</button>)}
      {data && (data.tables.some((table) => table.id !== visible?.id) ? <ul className="moku-table-list">{data.tables.filter((table) => table.id !== visible?.id).map((table) => (
        <li key={table.id}><Link href={tablePath(table.id)}><UsersRound size={19} aria-hidden="true" /><span><strong>{table.title}</strong><small>{table.subject} · {table.invited ? "Invited" : phaseLabels[table.phase]}</small></span><span>{table.seats}/{table.capacity}</span></Link></li>
      ))}</ul> : !visible && !draft && <p className="moku-muted">No study tables are open to you yet.</p>)}
    </section>

    <DiscoverView embedded />
    <section className="moku-work-section" aria-labelledby="subject-communities">
      <h2 id="subject-communities">Subject communities</h2>
      {data?.communities.length ? <ul className="moku-subject-rail">{data.communities.map(({ subject, posts }) =>
        <li key={subject}><Link href={`/feed?tag=${encodeURIComponent(subject)}`}><BookOpen size={15} aria-hidden="true" /> {subject} <small>{posts}</small></Link></li>
      )}</ul> : <p className="moku-muted">Subject-tagged discussions from the last 90 days will appear here.</p>}
    </section>
  </div>;
}

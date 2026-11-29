"use client";

import { useEffect, useState, type FormEvent } from "react";
import Image from "next/image";
import Link from "next/link";
import { ArrowDown, ArrowRight, ArrowUp, BookOpen, Check, FileText, Lamp, Leaf, Notebook, Plus, Sprout, Timer } from "lucide-react";
import { deskItems, type DeskItem, type Entry, type Goals, type Subject, type Task, type Workspace } from "@/lib/moku/workspace-types";
import { studyTableDate, type Library } from "@/lib/moku/library-types";
import { useAppProfile } from "./app-shell";
import { errorText, json, request, studyDuration } from "./client";
import { useMokuRealtime } from "./realtime";
import { SavedPosts } from "./saved-posts";

type Commit = (command: Record<string, unknown>, attachment?: File) => Promise<boolean>;
const palette = ["sage", "amber", "slate", "berry"] as const;
const displayDate = (date: string) => new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(`${date}T00:00:00Z`));

function useWorkspace() {
  const [data, setData] = useState<Workspace>();
  const [revision, setRevision] = useState(0);
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    request<Workspace>("/api/workspace", { signal: controller.signal })
      .then((result) => { if (!controller.signal.aborted) setData(result); })
      .catch((cause) => { if (!controller.signal.aborted) setError(errorText(cause)); });
    return () => controller.abort();
  }, [revision]);

  const commit: Commit = async (command, attachment) => {
    if (pending) return false;
    setPending(true);
    setError("");
    try {
      if (attachment) {
        const form = new FormData();
        form.append("metadata", JSON.stringify(command));
        form.append("document", attachment);
        await request("/api/workspace", { method: "POST", body: form });
      } else await request("/api/workspace", json("POST", command));
      setRevision((value) => value + 1);
      return true;
    } catch (cause) { setError(errorText(cause)); return false; }
    finally { setPending(false); }
  };
  return { data, error, pending, commit, retry: () => { setError(""); setRevision((value) => value + 1); } };
}

function WorkspaceStatus({ data, error, retry }: Pick<ReturnType<typeof useWorkspace>, "data" | "error" | "retry">) {
  return error ? <p role="alert" className="moku-error">{error} {!data && <button type="button" className="moku-subtle-link" onClick={retry}>Try again</button>}</p>
    : !data ? <p className="moku-route-loading" role="status">Loading your workspace…</p> : null;
}

function SubjectPicker({ subjects, value, onChange }: { subjects: Subject[]; value: string; onChange: (value: string) => void }) {
  return <label>Subject<select className="moku-input" value={value} onChange={(event) => onChange(event.currentTarget.value)}>
    <option value="">No subject</option>{subjects.map((subject) => <option key={subject.id} value={subject.id}>{subject.name}</option>)}
  </select></label>;
}

type TaskDraft = { id?: string; title: string; subject: string; due: string; priority: Task["priority"] };
function TaskList({ data, commit, pending, subjectId }: { data: Workspace; commit: Commit; pending: boolean; subjectId?: string }) {
  const [draft, setDraft] = useState<TaskDraft>();
  const [filter, setFilter] = useState<"upcoming" | "completed" | "all">("upcoming");
  const forSubject = data.tasks.filter((task) => !subjectId || task.subject_id === subjectId);
  const tasks = forSubject.filter((task) => filter === "all" || !!task.completed_at === (filter === "completed"));

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft) return;
    if (await commit({ action: "task", id: draft.id, title: draft.title, subjectId: draft.subject || null, dueOn: draft.due || null, priority: draft.priority })) setDraft(undefined);
  }

  function move(task: Task, offset: number) {
    const other = tasks[tasks.indexOf(task) + offset];
    if (!other) return;
    const ids = data.tasks.map(({ id }) => id === task.id ? other.id : id === other.id ? task.id : id);
    void commit({ action: "reorder", ids });
  }

  return <section className="moku-work-section" aria-labelledby="workspace-tasks-title">
    <header className="moku-work-heading"><h2 id="workspace-tasks-title">Tasks</h2>
      <button type="button" className="moku-button" onClick={() => setDraft({ title: "", due: "", subject: subjectId ?? "", priority: "normal" })}><Plus size={17} aria-hidden="true" /> Add task</button></header>
    {draft && <form className="moku-form moku-work-editor" onSubmit={save}>
      <label>Task title<input className="moku-input" value={draft.title} maxLength={100} required onChange={(event) => setDraft({ ...draft, title: event.currentTarget.value })} /></label>
      <div className="moku-work-fields">
        <SubjectPicker subjects={data.subjects} value={draft.subject} onChange={(subject) => setDraft({ ...draft, subject })} />
        <label>Due date<input type="date" className="moku-input" value={draft.due} onChange={(event) => setDraft({ ...draft, due: event.currentTarget.value })} /></label>
        <label>Priority<select className="moku-input" value={draft.priority} onChange={(event) => setDraft({ ...draft, priority: event.currentTarget.value as Task["priority"] })}>
          <option value="normal">Normal</option><option value="high">High</option><option value="low">Low</option>
        </select></label>
      </div>
      <div className="moku-inline-actions"><button className="moku-button moku-button--primary" type="submit" disabled={pending}>Save task</button>
        <button className="moku-subtle-link" type="button" onClick={() => setDraft(undefined)}>Cancel</button></div>
    </form>}
    <div className="moku-feed-tabs" aria-label="Filter tasks">{(["upcoming", "completed", "all"] as const).map((choice) => <button type="button" aria-pressed={choice === filter} key={choice} onClick={() => setFilter(choice)}>{choice[0].toUpperCase() + choice.slice(1)}</button>)}</div>
    {!tasks.length && <p className="moku-muted">{filter === "completed" ? "Completed tasks will appear here." : "No tasks in this view."}</p>}
    <ul className="moku-task-list">{tasks.map((task, index) => <li key={task.id} id={`task-${task.id}`} data-complete={!!task.completed_at || undefined}>
      <button className="moku-task-check" type="button" disabled={pending} aria-pressed={!!task.completed_at} aria-label={`${task.completed_at ? "Reopen" : "Complete"} ${task.title}`} onClick={() => void commit({ action: "complete", id: task.id, completed: !task.completed_at })}><Check size={15} aria-hidden="true" /></button>
      <div><strong>{task.title}</strong><small>
        {data.subjects.find(({ id }) => id === task.subject_id)?.name || "Independent study"}
        {task.due_on && ` · ${task.due_on < data.today && !task.completed_at ? "Overdue" : "Due"} ${displayDate(task.due_on)}`}
        {task.priority !== "normal" && ` · ${task.priority === "high" ? "High" : "Low"} priority`}
      </small></div>
      <div className="moku-task-actions">
        {!task.completed_at && <Link className="moku-subtle-link" href={`/focus?task=${task.id}`}><Timer size={15} aria-hidden="true" /> Focus</Link>}
        <details className="moku-post-more"><summary>Manage</summary><div className="moku-inline-actions">
          <button className="moku-subtle-link" type="button" onClick={() => setDraft({ id: task.id, title: task.title, due: task.due_on ?? "", subject: task.subject_id ?? "", priority: task.priority })}>Edit</button>
          <button className="moku-icon-button" type="button" disabled={pending || index === 0} onClick={() => move(task, -1)} aria-label={`Move ${task.title} up`}><ArrowUp size={14} /></button>
          <button className="moku-icon-button" type="button" disabled={pending || index === tasks.length - 1} onClick={() => move(task, 1)} aria-label={`Move ${task.title} down`}><ArrowDown size={14} /></button>
          <button className="moku-subtle-link" type="button" disabled={pending} onClick={() => { if (window.confirm(`Delete ${task.title}?`)) void commit({ action: "delete", item: "task", id: task.id }); }}>Delete</button>
        </div></details>
      </div>
    </li>)}</ul>
  </section>;
}

function GoalMeter({ title, seconds, minutes }: { title: string; seconds: number; minutes: number }) {
  return <div className="moku-goal-meter"><div><span>{title}</span><strong>{studyDuration(seconds)} / {minutes}m</strong></div>
    <progress aria-label={title} value={Math.min(seconds, minutes * 60)} max={minutes * 60} /></div>;
}

const ornament = { notebook: Notebook, seedling: Sprout, fern: Leaf, lamp: Lamp };

function DeskTables({ userId }: { userId?: string }) {
  const [tables, setTables] = useState<Library["tables"]>([]);
  const [revision, setRevision] = useState(0);
  useMokuRealtime(userId ? "moku:user:" + userId : undefined, () => setRevision((value) => value + 1), "table:changed", false);
  useEffect(() => {
    const controller = new AbortController();
    request<Library>("/api/library", { signal: controller.signal })
      .then((data) => setTables(data.tables.filter(({ joined, invited }) => joined || invited)))
      .catch(() => {});
    return () => controller.abort();
  }, [revision]);
  if (!tables.length) return null;
  return <section className="moku-work-section"><h2>Study tables</h2><ul className="moku-deadlines">{tables.slice(0, 3).map((table) =>
    <li key={table.id}><span className="moku-muted">{table.scheduledAt && !table.lastRound
      ? <time dateTime={table.scheduledAt}>{studyTableDate(table.scheduledAt)} IST</time> : table.invited ? "Invited" : "Open"}</span>
      <Link href={`/library?table=${table.id}#study-table`}>{table.title}</Link></li>)}</ul></section>;
}

export function DeskView() {
  const workspace = useWorkspace();
  const { data, pending, commit } = workspace;
  const profile = useAppProfile();
  const hour = Number(new Intl.DateTimeFormat("en-GB", { hour: "numeric", hourCycle: "h23", timeZone: "Asia/Kolkata" }).format(new Date()));
  const greeting = hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";
  const Ornament = ornament[data?.goals.desk_item ?? "notebook"];
  const deadlines = data?.tasks.filter((task) => task.due_on && !task.completed_at).sort((a, b) => a.due_on!.localeCompare(b.due_on!)).slice(0, 3) ?? [];
  const [unread, setUnread] = useState(0);
  useEffect(() => { void request<{ unread: number }>("/api/notifications?limit=1").then(({ unread }) => setUnread(unread)).catch(() => {}); }, []);
  return <div className="moku-desk">
    <header className="moku-desk-hero">
      <div className="moku-desk-intro"><p className="moku-muted">{greeting}{profile?.displayName ? `, ${profile.displayName}` : ""}</p>
        <h1>My Desk</h1>
        <Link className="moku-button moku-button--primary" href="/focus">Start focus <ArrowRight size={17} aria-hidden="true" /></Link></div>
      <Image src="/quiet-library/daylight.webp" alt="" fill priority sizes="(max-width: 760px) 100vw, 1000px" />
      <figure className="moku-desk-ornament"><Ornament size={22} aria-hidden="true" /><figcaption>{deskItems[data?.goals.desk_item ?? "notebook"].name}</figcaption></figure>
    </header>
    <WorkspaceStatus {...workspace} />
    {data && <div className="moku-desk-layout"><div>
      <TaskList data={data} commit={commit} pending={pending} />
      {!!data.subjects.length && <section className="moku-work-section"><header className="moku-work-heading"><h2>Subjects</h2><Link href="/subjects" className="moku-subtle-link">All subjects <ArrowRight size={15} /></Link></header>
        <ul className="moku-subject-rail">{data.subjects.slice(0, 5).map((subject) => <li key={subject.id} data-color={subject.color}><Link href={`/subjects/${subject.id}`}>{subject.name}</Link></li>)}</ul></section>}
    </div><aside className="moku-desk-context">
      <section className="moku-work-section"><header className="moku-work-heading"><h2>Focus goals</h2></header>
        <GoalMeter title="Today" seconds={data.stats.days.find(({ date }) => date === data.today)?.seconds ?? 0} minutes={data.goals.daily_minutes} />
        <GoalMeter title="This week" seconds={data.stats.days.filter(({ date }) => date >= data.weekOf).reduce((total, day) => total + day.seconds, 0)} minutes={data.goals.weekly_minutes} />
        <Link href="/progress" className="moku-subtle-link">Progress and goals <ArrowRight size={15} /></Link></section>
      <section className="moku-work-section"><h2>Upcoming deadlines</h2>{deadlines.length ? <ul className="moku-deadlines">{deadlines.map((task) => <li key={task.id}><time dateTime={task.due_on!}>{displayDate(task.due_on!)}</time><a href={`#task-${task.id}`}>{task.title}</a></li>)}</ul> : <p className="moku-muted">Nothing due yet.</p>}</section>
      <DeskTables userId={profile?.id} />
      {data.stats.recent[0] && <section className="moku-work-section"><h2>Last focus block</h2><p>{data.stats.recent[0].topic} · {studyDuration(data.stats.recent[0].seconds)}</p><Link className="moku-subtle-link" href="/progress">Review progress <ArrowRight size={15} /></Link></section>}
      {!!data.stats.focusing.length && <section className="moku-work-section"><h2>Studying now</h2><ul className="moku-contribution-list">{data.stats.focusing.map((person) => <li key={person.id}><Link className="moku-subtle-link" href={`/u/${person.username}`}>{person.displayName}</Link></li>)}</ul></section>}
      <section className="moku-work-section"><h2>Close at hand</h2><Link className="moku-subtle-link" href="/bookshelf">Bookshelf <ArrowRight size={15} /></Link><Link className="moku-subtle-link" href="/notifications">{unread ? `${unread} unread notifications` : "Notifications"} <ArrowRight size={15} /></Link></section>
    </aside></div>}
  </div>;
}

type SubjectDraft = Pick<Subject, "name" | "objective" | "color"> & { id?: string };
export function SubjectsView({ id }: { id?: string }) {
  const workspace = useWorkspace();
  const { data, pending, commit } = workspace;
  const selected = data?.subjects.find((item) => item.id === id);
  const [draft, setDraft] = useState<SubjectDraft>();
  return <div className="moku-narrow">
    {id && <Link href="/subjects" className="moku-back">Subjects</Link>}
    <header className="moku-page-head"><div><h1>{selected?.name ?? "Subjects"}</h1>{selected?.objective && <p>{selected.objective}</p>}</div>
      {!id && <button className="moku-button" type="button" onClick={() => setDraft({ name: "", objective: "", color: "sage" })}><Plus size={17} aria-hidden="true" /> Add subject</button>}
      {selected && <button type="button" className="moku-button" onClick={() => setDraft(selected)}>Edit subject</button>}</header>
    <WorkspaceStatus {...workspace} />
    {draft && <form className="moku-form moku-work-editor" onSubmit={async (event) => {
      event.preventDefault();
      if (await commit({ action: "subject", ...draft })) setDraft(undefined);
    }}>
      <label>Subject name<input className="moku-input" required maxLength={48} value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.currentTarget.value })} /></label>
      <label>Study objective<textarea className="moku-input" maxLength={200} rows={2} value={draft.objective} onChange={(event) => setDraft({ ...draft, objective: event.currentTarget.value })} /></label>
      <label>Color<select className="moku-input" value={draft.color} onChange={(event) => setDraft({ ...draft, color: event.currentTarget.value as Subject["color"] })}>{palette.map((color) => <option key={color}>{color}</option>)}</select></label>
      <div className="moku-inline-actions"><button type="submit" className="moku-button moku-button--primary" disabled={pending}>Save subject</button><button type="button" className="moku-subtle-link" onClick={() => setDraft(undefined)}>Cancel</button>
        {draft.id && <button type="button" className="moku-subtle-link" disabled={pending} onClick={async () => { if (window.confirm("Delete this subject? Its tasks and resources will become unassigned.") && await commit({ action: "delete", item: "subject", id: draft.id })) setDraft(undefined); }}>Delete subject</button>}</div>
    </form>}
    {data && !id && (data.subjects.length ? <ul className="moku-subject-index">{data.subjects.map((item) => <li key={item.id} data-color={item.color}><Link href={`/subjects/${item.id}`}>
      <BookOpen size={20} aria-hidden="true" /><div><strong>{item.name}</strong><p>{item.objective}</p></div><ArrowRight size={17} aria-hidden="true" />
    </Link></li>)}</ul> : <p className="moku-muted">Add a subject to organize related tasks and study material.</p>)}
    {data && id && !selected && <p className="moku-muted">This subject is unavailable.</p>}
    {data && selected && <>
      <div className="moku-inline-actions moku-subject-controls"><Link className="moku-button" href={`/focus?subject=${selected.id}`}>Focus on this subject</Link><Link className="moku-subtle-link" href={`/feed?tag=${encodeURIComponent(selected.name.toLowerCase())}&filter=questions`}>Community questions</Link></div>
      <TaskList data={data} commit={commit} pending={pending} subjectId={selected.id} />
      <EntryList data={data} commit={commit} pending={pending} subjectId={selected.id} />
      <section className="moku-work-section"><h2>Recent focus</h2>
        <p>{studyDuration(data.stats.distribution.find((item) => item.subject_id === selected.id)?.seconds ?? 0)} over the last 63 days</p>
        <ul className="moku-contribution-list">{data.stats.recent.filter((item) => item.subjectId === selected.id).map((item) => <li key={item.id}>{displayDate(item.date)} · {item.topic} · {studyDuration(item.seconds)}</li>)}</ul>
      </section>
    </>}
  </div>;
}

type EntryDraft = { id?: string; kind: Entry["kind"]; title: string; text: string; link: string; subject: string; file?: File };
function EntryList({ data, commit, pending, subjectId }: { data: Workspace; commit: Commit; pending: boolean; subjectId?: string }) {
  const [draft, setDraft] = useState<EntryDraft>();
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState<Entry["kind"] | "all">("all");
  const results = data.entries.filter((entry) => (!subjectId || entry.subject_id === subjectId) && (kind === "all" || entry.kind === kind) && `${entry.title} ${entry.body}`.toLowerCase().includes(query.trim().toLowerCase()));
  return <section className="moku-work-section" aria-label="Personal notes and resources">
    <header className="moku-work-heading"><h2>Notes and resources</h2><button type="button" className="moku-button" onClick={() => setDraft({ kind: "note", title: "", text: "", link: "", subject: subjectId ?? "" })}><Plus size={17} aria-hidden="true" /> Add item</button></header>
    {draft && <form className="moku-form moku-work-editor" onSubmit={async (event) => {
      event.preventDefault();
      if (await commit({ action: "entry", id: draft.id, kind: draft.kind, title: draft.title, text: draft.text, link: draft.link || undefined, subjectId: draft.subject || null }, draft.file)) setDraft(undefined);
    }}>
      <div className="moku-work-fields"><label>Item type<select className="moku-input" value={draft.kind} disabled={!!draft.id} onChange={(event) => setDraft({ ...draft, kind: event.currentTarget.value as Entry["kind"], file: undefined, link: "" })}>
        <option value="note">Personal note</option><option value="link">Academic link</option><option value="document">PDF</option>{draft.kind === "answer" && <option value="answer">Saved answer</option>}
      </select></label><SubjectPicker subjects={data.subjects} value={draft.subject} onChange={(subject) => setDraft({ ...draft, subject })} /></div>
      <label>Item title<input className="moku-input" value={draft.title} required maxLength={120} onChange={(event) => setDraft({ ...draft, title: event.currentTarget.value })} /></label>
      {draft.kind === "link" && <label>Link<input className="moku-input" type="url" value={draft.link} required onChange={(event) => setDraft({ ...draft, link: event.currentTarget.value })} /></label>}
      {draft.kind === "document" && <label>PDF document<input type="file" accept="application/pdf" className="moku-input" required={!draft.id} onChange={(event) => setDraft({ ...draft, file: event.currentTarget.files?.[0] })} /></label>}
      <label>Notes<textarea className="moku-input" maxLength={4000} rows={4} value={draft.text} onChange={(event) => setDraft({ ...draft, text: event.currentTarget.value })} /></label>
      <div className="moku-inline-actions"><button type="submit" className="moku-button moku-button--primary" disabled={pending}>Save item</button><button type="button" className="moku-subtle-link" onClick={() => setDraft(undefined)}>Cancel</button></div>
    </form>}
    <div className="moku-work-fields">
      <label className="moku-composer-label">Search notes and resources<input className="moku-input" type="search" value={query} onChange={(event) => setQuery(event.currentTarget.value)} /></label>
      <label className="moku-composer-label">Item type<select className="moku-input" value={kind} onChange={(event) => setKind(event.currentTarget.value as typeof kind)}><option value="all">All items</option><option value="note">Notes</option><option value="link">Links</option><option value="document">Documents</option><option value="answer">Saved answers</option></select></label>
    </div>
    {!results.length && <p className="moku-muted">No items in this view.</p>}
    <ul className="moku-entry-list">{results.map((item) => <li key={item.id}>
      <div><FileText size={18} aria-hidden="true" /><strong>{item.title}</strong></div>
      {item.body && <p>{item.body}</p>}
      {item.link && <a className="moku-subtle-link" href={item.link} rel="noreferrer" target="_blank">Open link <ArrowRight size={15} /></a>}
      {item.kind === "document" && <a href={`/api/workspace/document/${item.id}`} className="moku-subtle-link">Download {item.file_name || "PDF"}</a>}
      {item.answerPath && <Link className="moku-subtle-link" href={item.answerPath}>Open answer</Link>}
      <div className="moku-inline-actions"><button type="button" className="moku-subtle-link" onClick={() => setDraft({ id: item.id, title: item.title, text: item.body, kind: item.kind, link: item.link ?? "", subject: item.subject_id ?? "" })}>Edit</button>
        <button type="button" className="moku-subtle-link" disabled={pending} onClick={() => { if (window.confirm(`Delete ${item.title}?`)) void commit({ action: "delete", item: "entry", id: item.id }); }}>Delete</button></div>
    </li>)}</ul>
  </section>;
}

export function BookshelfView() {
  const workspace = useWorkspace();
  const [tab, setTab] = useState<"personal" | "posts">("personal");
  return <div className="moku-narrow"><header className="moku-page-head"><h1>Bookshelf</h1></header>
    <div className="moku-feed-tabs" aria-label="Bookshelf views"><button type="button" aria-pressed={tab === "personal"} onClick={() => setTab("personal")}>Notes and resources</button><button type="button" aria-pressed={tab === "posts"} onClick={() => setTab("posts")}>Saved posts</button></div>
    {tab === "posts" ? <SavedPosts /> : <><WorkspaceStatus {...workspace} />{workspace.data && <EntryList data={workspace.data} commit={workspace.commit} pending={workspace.pending} />}</>}
  </div>;
}

function GoalsForm({ goals, sessions, commit, pending }: { goals: Goals; sessions: number; commit: Commit; pending: boolean }) {
  const [daily, setDaily] = useState(String(goals.daily_minutes));
  const [weekly, setWeekly] = useState(String(goals.weekly_minutes));
  const [item, setItem] = useState(goals.desk_item);
  const [saved, setSaved] = useState(false);
  return <form className="moku-form moku-work-editor" onSubmit={async (event) => { event.preventDefault(); setSaved(await commit({ action: "goals", daily: Number(daily), weekly: Number(weekly), deskItem: item })); }}>
    <div className="moku-work-fields"><label>Daily minutes<input className="moku-input" type="number" min="5" max="600" value={daily} onChange={(event) => setDaily(event.currentTarget.value)} required /></label><label>Weekly minutes<input className="moku-input" type="number" min="5" max="4200" value={weekly} onChange={(event) => setWeekly(event.currentTarget.value)} required /></label></div>
    <fieldset className="moku-desk-items"><legend>Desk item</legend>{(Object.keys(deskItems) as DeskItem[]).map((key) => {
      const Icon = ornament[key];
      const requirement = deskItems[key].sessions;
      return <label key={key} data-locked={sessions < requirement || undefined}><input type="radio" name="desk-item" value={key} disabled={sessions < requirement} checked={key === item} onChange={() => setItem(key)} />
        <Icon size={19} aria-hidden="true" /><span>{deskItems[key].name}{sessions < requirement && <small>{requirement} sessions to unlock</small>}</span></label>;
    })}</fieldset>
    <button type="submit" className="moku-button moku-button--primary" disabled={pending}>Save goals</button>
    {saved && <p className="moku-status" role="status">Goals saved.</p>}
  </form>;
}

export function ProgressView({ selectedSession }: { selectedSession?: string }) {
  const workspace = useWorkspace();
  const { data, commit, pending } = workspace;
  const [week, setWeek] = useState<string>();
  const [reflectionDraft, setReflection] = useState<{ id: string; text: string } | null>();
  const [saved, setSaved] = useState("");
  const [past, setPast] = useState(false);
  const target = data?.stats.recent.find(({ id }) => id === selectedSession);
  const reflection = reflectionDraft === undefined && target ? { id: target.id, text: target.reflection ?? "" } : reflectionDraft;
  const calendar = data ? Array.from({ length: 28 }, (_, i) => {
    const date = new Date(Date.parse(data.today + "T00:00:00Z") - (27 - i + (past ? 28 : 0)) * 86400000).toISOString().slice(0, 10);
    return { date, seconds: data.stats.days.find((day) => day.date === date)?.seconds ?? 0 };
  }) : [];
  return <div className="moku-narrow"><header className="moku-page-head"><h1>Progress</h1></header><WorkspaceStatus {...workspace} />
    {data && <>
      <div className="moku-progress-totals"><div><strong>{data.stats.lifetimeSessions}</strong><span>Focus sessions</span></div><div><strong>{data.stats.completedTasks}</strong><span>Completed tasks</span></div></div>
      <section className="moku-work-section"><header className="moku-work-heading"><h2>Study calendar</h2><button className="moku-button" type="button" onClick={() => setPast(!past)}>{past ? "Recent days" : "Previous days"}</button></header>
        <ol className="moku-progress-calendar">{calendar.map(({ date, seconds }) => <li key={date} data-studied={seconds>0 || undefined} aria-label={`${displayDate(date)}, ${studyDuration(seconds)}`}>
          <time dateTime={date}>{displayDate(date)}</time><small>{seconds ? studyDuration(seconds) : "–"}</small>
        </li>)}</ol></section>
      <section className="moku-work-section"><h2>Focus by subject</h2>{data.stats.distribution.length ? <ul className="moku-division-list">{data.stats.distribution.map((item) => <li key={item.subject_id ?? "independent"}><strong>{item.name ?? "Independent study"}</strong><span>{studyDuration(item.seconds)}</span></li>)}</ul> : <p className="moku-muted">Finish a focus session to see your study time here.</p>}</section>
      <section className="moku-work-section"><h2>Goals and desk items</h2><GoalsForm goals={data.goals} sessions={data.stats.lifetimeSessions} commit={commit} pending={pending} /></section>
      <section className="moku-work-section"><h2>Weekly reflection</h2><form className="moku-form" onSubmit={async (event) => { event.preventDefault(); if (await commit({ action: "week", date: data.weekOf, text: week ?? data.reflection })) setSaved("Reflection saved."); }}>
        <label>Week of {displayDate(data.weekOf)}<textarea rows={3} className="moku-input" maxLength={1600} value={week ?? data.reflection} onChange={(event) => setWeek(event.currentTarget.value)} /></label><button type="submit" className="moku-button" disabled={pending}>Save weekly reflection</button></form></section>
      <section className="moku-work-section" id="session-reflection"><h2>Recent sessions</h2><ul className="moku-restricted-list">{data.stats.recent.map((item) => <li key={item.id}><span>{item.topic} · {studyDuration(item.seconds)}{item.tableId && " · Shared table"}</span><button type="button" className="moku-subtle-link" onClick={() => setReflection({ id: item.id, text: item.reflection ?? "" })}>{item.reflection ? "Edit reflection" : "Reflect"}</button></li>)}</ul>
      {reflection && <form className="moku-form" onSubmit={async (event) => { event.preventDefault(); if (await commit({ action: "session", ...reflection })) { setReflection(null); setSaved("Session reflection saved."); } }}><label>Session reflection<textarea className="moku-input" maxLength={1000} rows={3} value={reflection.text} onChange={(event) => setReflection({ ...reflection, text: event.currentTarget.value })} /></label><button type="submit" className="moku-button" disabled={pending}>Save session reflection</button></form>}
      {saved && <p className="moku-status" role="status">{saved}</p>}</section>
    </>}
  </div>;
}

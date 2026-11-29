"use client";

import { useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import Image from "next/image";
import { useRouter } from "next/navigation";
import {
  ArrowLeft,
  ArrowRight,
  LogOut,
  MessageCircle,
  Pencil,
} from "lucide-react";
import { AvatarPicker } from "./avatar-picker";
import { errorText, imageError, json, request } from "./client";
import { PersonAvatar } from "./person-avatar";
import type { Post, Profile, Relationship } from "./types";

function ProfileForm({
  profile,
  onSaved,
}: {
  profile: Profile;
  onSaved: (profile: Profile) => void;
}) {
  const router = useRouter();
  const [displayName, setDisplayName] = useState(profile.displayName);
  const [username, setUsername] = useState(profile.username);
  const [bio, setBio] = useState(profile.bio);
  const [tags, setTags] = useState(profile.studyTags.join(", "));
  const [university, setUniversity] = useState(profile.university ?? "");
  const [interests, setInterests] = useState(profile.interests?.join(", ") ?? "");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    setPending(true);
    setError("");
    try {
      const { profile: next } = await request<{ profile: Profile }>(
        "/api/profile",
        json("PATCH", {
          displayName: displayName.trim(),
          username: username.trim().toLowerCase(),
          bio: bio.trim(),
          university,
          interests: interests.split(",").map((value) => value.trim()).filter(Boolean),
          studyTags: [
            ...new Set(
              tags
                .split(",")
                .map((tag) => tag.trim())
                .filter(Boolean),
            ),
          ],
        }),
      );
      onSaved(next);
      router.refresh();
    } catch (error) {
      setError(errorText(error));
    } finally {
      setPending(false);
    }
  }

  return (
    <form className="moku-form" onSubmit={save}>
      <label>
        Display name
        <input
          className="moku-input"
          name="displayName"
          autoComplete="nickname"
          maxLength={60}
          value={displayName}
          onChange={(event) => setDisplayName(event.target.value)}
          required
        />
      </label>
      <label>
        Username
        <input
          className="moku-input"
          name="username"
          autoComplete="username"
          autoCapitalize="none"
          spellCheck={false}
          minLength={3}
          maxLength={24}
          pattern="[A-Za-z0-9_]+"
          aria-describedby="username-hint"
          value={username}
          onChange={(event) => setUsername(event.target.value)}
          required
        />
      </label>
      <small id="username-hint" className="moku-field-hint">
        3–24 letters, numbers or underscores.
      </small>
      <label>
        Bio
        <textarea
          className="moku-input"
          rows={3}
          name="bio"
          maxLength={160}
          value={bio}
          onChange={(event) => setBio(event.target.value)}
        />
      </label>
      <label>
        Study tags
        <input
          className="moku-input"
          name="studyTags"
          maxLength={160}
          placeholder="Calculus, Web development"
          value={tags}
          onChange={(event) => setTags(event.target.value)}
          aria-describedby="tags-hint"
        />
      </label>
      <label>University <input className="moku-input" name="university" maxLength={80} value={university} onChange={(event) => setUniversity(event.currentTarget.value)} /></label>
      <label>Academic interests <input className="moku-input" name="interests" maxLength={220} value={interests} placeholder="Data visualization, learning sciences" onChange={(event) => setInterests(event.currentTarget.value)} /></label>
      <small id="tags-hint" className="moku-field-hint">
        Separate tags with commas.
      </small>
      {error && (
        <p className="moku-error" role="alert">
          {error}
        </p>
      )}
      <button
        className="moku-button moku-button--primary"
        type="submit"
        disabled={pending}
      >
        {pending ? "Saving…" : "Save profile"}{" "}
        <ArrowRight size={17} />
      </button>
    </form>
  );
}

export function ProfileView({
  username,
  viewerId,
  inboxEnabled = false,
}: {
  username?: string;
  viewerId?: string;
  inboxEnabled?: boolean;
}) {
  const router = useRouter();
  const [result, setResult] = useState<{
    profile: Profile | null;
    error: string;
  }>();
  const [retry, setRetry] = useState(0);
  const [editing, setEditing] = useState(false);
  const [pending, setPending] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const [connection, setConnection] = useState<Relationship>();
  const [reportOpen, setReportOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [retryPhoto, setRetryPhoto] = useState<File>();
  const profile = result?.profile;
  const own = !username || profile?.id === viewerId;

  useEffect(() => {
    const controller = new AbortController();
    const path = username
      ? `/api/profile?username=${encodeURIComponent(username)}`
      : "/api/profile";
    request<{ profile: Profile | null; relationship?: Relationship }>(path, { signal: controller.signal })
      .then((data) => {
        if (!controller.signal.aborted) {
          setResult({ profile: data.profile, error: "" });
          setConnection(data.relationship);
        }
      })
      .catch((error) => {
        if (!controller.signal.aborted)
          setResult({ profile: null, error: errorText(error) });
      });
    return () => controller.abort();
  }, [retry, username]);

  async function updateAvatar(file?: File, kind: "avatar" | "banner" = "avatar") {
    if (pending) return;
    const issue = file && imageError(file);
    if (issue) return setError(issue);
    setPending(true);
    setRetryPhoto(undefined);
    setError("");
    setStatus("");
    try {
      let init: RequestInit = { method: "DELETE" };
      if (file) {
        const body = new FormData();
        body.append("image", file);
        init = { method: "POST", body };
      }
      const { profile: next } = await request<{ profile: Profile }>(
        `/api/profile/${kind}`,
        init,
      );
      setResult({ profile: next, error: "" });
      setStatus(kind === "banner" ? (file ? "Profile banner updated." : "Profile banner removed.") : (file ? "Profile photo updated." : "Profile photo removed."));
      router.refresh();
    } catch (error) {
      setError(errorText(error));
      if (kind === "avatar") setRetryPhoto(file);
    } finally {
      setPending(false);
    }
  }

  async function change(action: "follow" | "mute" | "block" | "report", value?: boolean) {
    if (!profile || pending) return;
    if (action === "block" && value && !window.confirm(`Block ${profile.displayName}?`)) return;
    setPending(true);
    setError("");
    try {
      const { relationship } = await request<{ relationship: Relationship }>(`/api/connections/${profile.id}`,
        json("PATCH", action === "report" ? { action, reason } : { action, value }));
      setConnection(relationship);
      if (action === "report") { setStatus("Report received."); setReportOpen(false); }
      if (action === "block" && value) router.push("/library");
    } catch (cause) { setError(errorText(cause)); }
    finally { setPending(false); }
  }

  async function logout() {
    setPending(true);
    setError("");
    try {
      await request("/api/auth/logout", json("POST", {}));
      router.replace("/auth/login");
      router.refresh();
    } catch (error) {
      setError(errorText(error));
      setPending(false);
    }
  }

  return (
    <div className="moku-person-journal">
      {username && (
        <Link href="/library" className="moku-back">
          <ArrowLeft size={15} /> Library
        </Link>
      )}
      <header className="moku-page-head">
        <div>
          <h1>{own ? "My profile" : "Profile"}</h1>
        </div>
      </header>
      {!result ? (
        <p className="moku-empty" role="status">
          Loading profile…
        </p>
      ) : !profile ? (
        <section className="moku-empty">
          <h2>{result.error || "Profile unavailable"}</h2>
          <button
            className="moku-button"
            type="button"
            onClick={() => {
              setResult(undefined);
              setRetry(retry + 1);
            }}
          >
            Try again
          </button>
        </section>
      ) : (
        <>
          <section className="moku-panel moku-profile-card">
            <div className="moku-profile-banner" aria-hidden="true">
              <Image src={profile.bannerUrl || "/quiet-library/daylight.webp"} alt="" fill sizes="(max-width: 760px) 94vw, 820px" unoptimized={!!profile.bannerUrl} />
            </div>
            <div className="moku-profile-summary">
              <span className="moku-profile-picture">
                <PersonAvatar person={profile} size="xl" />
              </span>
              <div>
                <h2>{profile.displayName}</h2>
                <p>@{profile.username}</p>
                {profile.university && <p>{profile.university}</p>}
                {connection && <p className="moku-profile-counts"><strong>{connection.followers}</strong> {connection.followers === 1 ? "follower" : "followers"}<span aria-hidden="true"> · </span><strong>{connection.followingCount}</strong> following</p>}
              </div>
              {own ? (
                <button
                  className="moku-button"
                  type="button"
                  aria-expanded={editing}
                  onClick={() => setEditing(!editing)}
                >
                  <Pencil size={16} />
                  {editing ? "Close editor" : "Edit profile"}
                </button>
              ) : (
                <div className="moku-inline-actions moku-profile-actions">
                  {connection && <button type="button" className={"moku-button " + (connection.following ? "" : "moku-button--primary")} aria-pressed={connection.following} disabled={pending}
                    onClick={() => void change("follow", !connection.following)}>{connection.following ? "Following" : connection.followsYou ? "Follow back" : "Follow"}</button>}
                  {inboxEnabled && <Link
                    href={`/inbox?to=${encodeURIComponent(profile.username)}`}
                    className="moku-button"
                  >
                    <MessageCircle size={17} /> Message
                  </Link>}
                  <details className="moku-post-more"><summary>More actions</summary><div className="moku-inline-actions">
                    <button type="button" className="moku-subtle-link" disabled={pending} onClick={() => void change("mute", !connection?.muted)}>{connection?.muted ? "Unmute" : "Mute"}</button>
                    <button type="button" className="moku-subtle-link" disabled={pending} onClick={() => void change("block", true)}>Block</button>
                    <button type="button" className="moku-subtle-link" aria-expanded={reportOpen} onClick={() => setReportOpen(!reportOpen)}>Report</button>
                  </div></details>
                </div>
              )}
            </div>
            <div className="moku-profile-details" hidden={!profile.bio && !profile.studyTags.length && !profile.interests?.length && !reportOpen}>
              {profile.bio && <p>{profile.bio}</p>}
              {!!profile.interests?.length && <p>{profile.interests.join(" · ")}</p>}
              {profile.studyTags.length > 0 && (
                <ul className="moku-tags" aria-label="Study tags">
                  {profile.studyTags.map((tag) => (
                    <li key={tag}>{tag}</li>
                  ))}
                </ul>
              )}
              {reportOpen && <form className="moku-form" onSubmit={(event) => { event.preventDefault(); void change("report"); }}>
                <label>Why are you reporting this profile?<input className="moku-input" maxLength={500} value={reason} onChange={(event) => setReason(event.currentTarget.value)} required /></label>
                <button type="submit" className="moku-button" disabled={pending || !reason.trim()}>Submit report</button>
              </form>}
            </div>
          </section>
          {own && editing && (
            <section className="moku-panel moku-profile-editor">
              <h2>Edit profile</h2>
              <div className="moku-inline-actions">
                <AvatarPicker label={pending ? "Please wait…" : "Change photo"} onPick={(file) => void updateAvatar(file)} disabled={pending} />
                {retryPhoto && <button type="button" className="moku-button" onClick={() => void updateAvatar(retryPhoto)}>Retry photo</button>}
                {!!profile.avatarUrl && (
                  <button
                    type="button"
                    className="moku-button"
                    onClick={() => void updateAvatar()}
                    disabled={pending}
                  >
                    Remove photo
                  </button>
                )}
                <label className="moku-button moku-photo-label">Change banner<input type="file" className="sr-only" accept="image/jpeg,image/png,image/webp" disabled={pending} onChange={(event) => {
                  const file = event.currentTarget.files?.[0];
                  event.currentTarget.value = "";
                  if (file) void updateAvatar(file, "banner");
                }} /></label>
                {!!profile.bannerUrl && <button type="button" className="moku-button" disabled={pending} onClick={() => void updateAvatar(undefined, "banner")}>Remove banner</button>}
              </div>
              <ProfileForm
                profile={profile}
                onSaved={(next) => {
                  setResult({ profile: next, error: "" });
                  setEditing(false);
                  setStatus("Profile saved.");
                }}
              />
            </section>
          )}
          {!editing && <Contributions memberId={profile.id} />}
          {error && (
            <p className="moku-error" role="alert">
              {error}
            </p>
          )}
          {status && (
            <p className="moku-status" role="status">
              {status}
            </p>
          )}
          {own && (
            <div className="moku-inline-actions moku-logout">
              <button
                type="button"
                className="moku-button"
                disabled={pending}
                onClick={logout}
              >
                <LogOut size={17} /> Sign out
              </button>
              <Link className="moku-subtle-link" href="/privacy">
                Privacy
              </Link>
            </div>
          )}
        </>
      )}
    </div>
  );
}

function Contributions({ memberId }: { memberId: string }) {
  const [posts, setPosts] = useState<Post[]>();
  const [error, setError] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    request<{ items: Post[] }>(`/api/feed?author=${memberId}&limit=6`, { signal: controller.signal })
      .then(({ items }) => { if (!controller.signal.aborted) setPosts(items); })
      .catch((cause) => { if (!controller.signal.aborted) setError(errorText(cause)); });
    return () => controller.abort();
  }, [memberId]);
  return <section className="moku-settings-section" aria-label="Recent contributions">
    <h2>Recent contributions</h2>
    {error ? <p className="moku-error" role="alert">{error}</p> : !posts ? <p role="status">Loading posts…</p> : !posts.length ?
      <p className="moku-muted">No public posts yet.</p> : <ul className="moku-contribution-list">{posts.map((post) => <li key={post.id}><Link className="moku-subtle-link" href={`/posts/${post.id}`}>{post.text?.slice(0, 120) || post.studyLabel || (post.kind === "study_card" ? "Shared focus log" : "Photo post")} <ArrowRight size={15} aria-hidden="true" /></Link></li>)}</ul>}
  </section>;
}

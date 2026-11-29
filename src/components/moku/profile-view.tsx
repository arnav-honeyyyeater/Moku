"use client";

import { useEffect, useState, type ChangeEvent, type FormEvent } from "react";
import Link from "next/link";
import Image from "next/image";
import { useRouter } from "next/navigation";
import {
  ArrowLeft,
  ArrowRight,
  ImagePlus,
  LogOut,
  MessageCircle,
  Pencil,
} from "lucide-react";
import { errorText, imageError, json, request } from "./client";
import { PersonAvatar } from "./person-avatar";
import type { Profile } from "./types";

export function ProfileForm({
  profile,
  onSaved,
}: {
  profile?: Profile;
  onSaved?: (profile: Profile) => void;
}) {
  const router = useRouter();
  const [displayName, setDisplayName] = useState(profile?.displayName ?? "");
  const [username, setUsername] = useState(profile?.username ?? "");
  const [bio, setBio] = useState(profile?.bio ?? "");
  const [tags, setTags] = useState(profile?.studyTags.join(", ") ?? "");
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
      if (onSaved) onSaved(next);
      else router.replace("/feed");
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
        {pending ? "Saving…" : profile ? "Save profile" : "Go to the feed"}{" "}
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
  const profile = result?.profile;
  const own = !username || profile?.id === viewerId;

  useEffect(() => {
    const controller = new AbortController();
    const path = username
      ? `/api/profile?username=${encodeURIComponent(username)}`
      : "/api/profile";
    request<{ profile: Profile | null }>(path, { signal: controller.signal })
      .then((data) => {
        if (!controller.signal.aborted)
          setResult({ profile: data.profile, error: "" });
      })
      .catch((error) => {
        if (!controller.signal.aborted)
          setResult({ profile: null, error: errorText(error) });
      });
    return () => controller.abort();
  }, [retry, username]);

  async function updateAvatar(event?: ChangeEvent<HTMLInputElement>) {
    const file = event?.target.files?.[0];
    if (event) event.target.value = "";
    if (pending || (event && !file)) return;
    const issue = file && imageError(file);
    if (issue) {
      setError(issue);
      return;
    }
    setPending(true);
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
        "/api/profile/avatar",
        init,
      );
      setResult({ profile: next, error: "" });
      setStatus(file ? "Profile photo updated." : "Profile photo removed.");
      router.refresh();
    } catch (error) {
      setError(errorText(error));
    } finally {
      setPending(false);
    }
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
        <Link href="/discover" className="moku-back">
          <ArrowLeft size={15} /> Discover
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
              <Image src="/quiet-library/daylight.webp" alt="" fill sizes="(max-width: 760px) 94vw, 820px" />
            </div>
            <div className="moku-profile-summary">
              <span className="moku-profile-picture">
                <PersonAvatar person={profile} size="xl" />
              </span>
              <div>
                <h2>{profile.displayName}</h2>
                <p>@{profile.username}</p>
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
                inboxEnabled && (
                  <Link
                    href={`/inbox?to=${encodeURIComponent(profile.username)}`}
                    className="moku-button"
                  >
                    <MessageCircle size={17} /> Message
                  </Link>
                )
              )}
            </div>
            <div className="moku-profile-details" hidden={!profile.bio && !profile.studyTags.length}>
              {profile.bio && <p>{profile.bio}</p>}
              {profile.studyTags.length > 0 && (
                <ul className="moku-tags" aria-label="Study tags">
                  {profile.studyTags.map((tag) => (
                    <li key={tag}>{tag}</li>
                  ))}
                </ul>
              )}
            </div>
          </section>
          {own && editing && (
            <section className="moku-panel moku-profile-editor">
              <h2>Edit profile</h2>
              <div className="moku-inline-actions">
                <label className="moku-button moku-photo-label">
                  <ImagePlus size={17} />{" "}
                  {pending ? "Please wait…" : "Change photo"}
                  <input
                    type="file"
                    className="sr-only"
                    accept="image/jpeg,image/png,image/webp"
                    onChange={updateAvatar}
                    disabled={pending}
                  />
                </label>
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

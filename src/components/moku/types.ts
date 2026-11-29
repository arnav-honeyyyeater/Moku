export interface Profile {
  id: string;
  username: string;
  displayName: string;
  bio: string;
  studyTags: string[];
  avatarUrl?: string | null;
  bannerUrl?: string | null;
  university?: string;
  interests?: string[];
}

export type PostType = "general" | "question" | "resource" | "study_update" | "poll" | "invitation" | "achievement";

export interface Post {
  id: string;
  kind: "post" | "study_card";
  author: Profile;
  text: string | null;
  imageUrl: string | null;
  createdAt: string;
  istDate: string | null;
  studySeconds: number | null;
  studySessionCount?: number | null;
  studyLabel?: string | null;
  heartCount: number;
  commentCount: number;
  hearted: boolean;
  postType?: PostType;
  tags?: string[];
  resourceUrl?: string | null;
  resourceName?: string | null;
  documentUrl?: string | null;
  eventAt?: string | null;
  acceptedAnswerId?: string | null;
  bookmarked?: boolean;
  poll?: { options: { label: string; choice: number; votes: number }[]; choice: number | null } | null;
}

export interface Comment {
  id: string;
  author: Profile;
  text: string;
  createdAt: string;
  parentId?: string | null;
}

export interface Relationship {
  followers: number;
  followingCount: number;
  following: boolean;
  followsYou: boolean;
  muted: boolean;
  blocked: boolean;
  unavailable: boolean;
}

export type StudyMode = `${number}/${number}`;

export interface StudySession {
  id: string;
  mode: StudyMode;
  topic: string | null;
  phase: "focus" | "break";
  status: "running" | "paused";
  deadlineAt: string | null;
  remainingMs: number | null;
  revision: number;
  subjectId?: string | null;
  taskId?: string | null;
  tableId?: string | null;
}

export interface StudyState {
  session: StudySession | null;
  todaySeconds: number;
  istDate: string;
  serverNow: string;
}

export interface Note {
  id: string;
  author: Profile;
  text: string | null;
  todaySeconds: number;
  hasNote: boolean;
  expiresAt: string | null;
  createdAt: string | null;
}

export interface Discovery {
  profile: Profile;
  live: { topic: string | null; deadlineAt: string; mode: StudyMode } | null;
  activity?: import("@/lib/moku/library-types").Activity | null;
  sharedInterests?: string[];
}

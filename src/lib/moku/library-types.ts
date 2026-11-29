import type { Profile, StudyMode } from "@/components/moku/types";

export const statusLabels = {
  focusing: "Focusing",
  break: "Taking a break",
  available: "Available to chat",
  looking: "Looking for a study partner",
  subject: "Studying",
  dnd: "Do not disturb",
  away: "Away",
} as const;

export type Activity = {
  status: keyof typeof statusLabels;
  subject?: string | null;
  deadlineAt?: string | null;
  mode?: StudyMode | null;
};

export type Presence = {
  audience: "private" | "connections" | "campus";
  shareSubject: boolean;
  shareTimer: boolean;
  kind: Exclude<Activity["status"], "focusing" | "break"> | null;
  subject: string | null;
  expiresAt: string | null;
};

export type StudyTable = {
  id: string;
  title: string;
  subject: string;
  objective: string;
  visibility: "campus" | "connections" | "invite";
  capacity: number;
  host: Profile;
  seats: number;
  isHost: boolean;
  joined: boolean;
  invited: boolean;
  phase: "waiting" | "focus" | "break";
  deadlineAt: string | null;
  lastRound: string | null;
  scheduledAt: string | null;
  presenceKey: string | null;
  mySeconds: number;
  members: { profile: Profile; activity: Activity | null }[];
};

export function studyTableDate(date: string) {
  return new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" }).format(new Date(date));
}

export type Library = {
  activeId: string | null;
  table: StudyTable | null;
  tables: StudyTable[];
  serverNow: string;
  communities: { subject: string; posts: number }[];
};

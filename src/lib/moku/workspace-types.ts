import type { Profile } from "@/components/moku/types";

export type Subject = { id: string; name: string; objective: string; color: "sage" | "amber" | "slate" | "berry" };
export type Task = { id: string; title: string; subject_id: string | null; due_on: string | null; priority: "low" | "normal" | "high"; completed_at: string | null };
export type Entry = { id: string; kind: "note" | "link" | "document" | "answer"; title: string; body: string; link: string | null; subject_id: string | null; file_name: string | null; answer_id: string | null; answerPath?: string };
export type DeskItem = "notebook" | "seedling" | "fern" | "lamp";
export type Goals = { daily_minutes: number; weekly_minutes: number; desk_item: DeskItem };

export const deskItems: Record<DeskItem, { name: string; sessions: number }> = {
  notebook: { name: "Notebook", sessions: 0 },
  seedling: { name: "Seedling", sessions: 1 },
  fern: { name: "Fern", sessions: 5 },
  lamp: { name: "Reading lamp", sessions: 12 },
};

export type Stats = {
  days: { date: string; seconds: number; sessions: number }[];
  distribution: { subject_id: string | null; name: string | null; seconds: number; sessions: number }[];
  recent: { id: string; date: string; topic: string; seconds: number; subjectId: string | null; taskId: string | null; reflection: string | null; tableId?: string | null }[];
  lifetimeSessions: number;
  completedTasks: number;
  focusing: Profile[];
};

export type Workspace = {
  today: string;
  weekOf: string;
  goals: Goals;
  subjects: Subject[];
  tasks: Task[];
  entries: Entry[];
  stats: Stats;
  reflection: string;
};

export function studyMinutes(mode: string) {
  if (!/^[1-9][0-9]{0,2}\/[1-9][0-9]?$/.test(mode)) return null;
  const [focus, rest] = mode.split("/").map(Number);
  return focus >= 5 && focus <= 120 && rest >= 1 && rest <= 30 ? { focus, rest } : null;
}

import { FocusView } from "@/components/moku/focus-view";
import type { StudyMode } from "@/components/moku/types";
import { studyMinutes } from "@/lib/moku/workspace-types";
import { z } from "zod";

export default async function FocusPage({ searchParams }: { searchParams: Promise<{ mode?: string; subject?: string; task?: string }> }) {
  const { mode, subject, task } = await searchParams;
  const uuid = z.uuid().optional();
  return <FocusView
    initialMode={typeof mode === "string" && studyMinutes(mode) ? mode as StudyMode : "25/5"}
    initialSubject={uuid.safeParse(subject).data}
    initialTask={uuid.safeParse(task).data}
  />;
}

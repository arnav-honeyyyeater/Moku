import { ProgressView } from "@/components/moku/workspace";
import { z } from "zod";

export default async function ProgressPage({ searchParams }: { searchParams: Promise<{ session?: string }> }) {
  const { session } = await searchParams;
  return <ProgressView selectedSession={z.uuid().safeParse(session).data} />;
}

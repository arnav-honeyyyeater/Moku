import { z } from "zod";
import { LibraryView } from "@/components/moku/library-view";
import "@/styles/library.css";

export default async function LibraryPage({ searchParams }: { searchParams: Promise<{ table?: string }> }) {
  const { table } = await searchParams;
  return <LibraryView selected={z.uuid().safeParse(table).data} inboxEnabled={process.env.DM_ENABLED === "true"} />;
}

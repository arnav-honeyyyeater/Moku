import { FocusView } from "@/components/moku/focus-view";
export default async function FocusPage({ searchParams }: { searchParams: Promise<{ mode?: string }> }) {
  const { mode } = await searchParams;
  return <FocusView initialMode={mode === "50/10" ? "50/10" : "25/5"} />;
}

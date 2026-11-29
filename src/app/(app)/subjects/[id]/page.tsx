import { SubjectsView } from "@/components/moku/workspace";

export default async function SubjectPage({ params }: { params: Promise<{ id: string }> }) {
  return <SubjectsView id={(await params).id} />;
}

import { StudyTour } from "@/components/moku/study-tour";

export default function SettingsTourPage() {
  return <StudyTour inboxEnabled={process.env.DM_ENABLED === "true"} />;
}

import { redirect } from "next/navigation";

export default function LegacyDetectorRedirect() {
  redirect("/detectors");
}

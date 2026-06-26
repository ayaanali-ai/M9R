import { redirect } from "next/navigation";

/**
 * The standalone upload page is consolidated into the Dashboard quick-upload
 * (one place to analyze a trace). This redirect keeps any old links working.
 */
export default function UploadRedirect() {
  redirect("/dashboard");
}

import { redirect } from "next/navigation";

/** The daily digest lives on the setup screen now. */
export default function DigestSettingsPage() {
  redirect("/onboard");
}

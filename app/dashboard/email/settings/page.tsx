import { redirect } from "next/navigation";

/** Old link → email settings inside the email app. */
export default function EmailSettingsRedirect() {
    redirect("/dashboard/email?tab=settings");
}

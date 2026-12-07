import { redirect } from "next/navigation";

/** Old link (Sent & replies) → the Unibox. */
export default function EmailMessagesRedirect() {
    redirect("/dashboard/email?tab=unibox");
}

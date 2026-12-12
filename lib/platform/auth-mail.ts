import { SignJWT, jwtVerify } from "jose";
import { authSecret } from "@/lib/demo-auth";
import { renderActionEmail, type ActionEmail } from "./email-template";
import { mailConfigured, sendMail } from "./mailer";

/** Links that prove someone owns an email address (confirm a new account, reset a password). */
type Purpose = "verify-email" | "password-reset";

export async function signLink(purpose: Purpose, claims: Record<string, string>, expiresIn: string) {
    return new SignJWT({ ...claims, purpose }).setProtectedHeader({ alg: "HS256" }).setIssuedAt().setExpirationTime(expiresIn).sign(authSecret);
}

export async function readLink(purpose: Purpose, token: string): Promise<Record<string, string> | null> {
    try {
        const { payload } = await jwtVerify(token, authSecret);
        return payload.purpose === purpose ? (payload as Record<string, string>) : null;
    } catch {
        return null;
    }
}

/** Without a mail provider, links are only ever printed to the local server log, never sent to the browser. */
export const canDeliverLinks = () => mailConfigured() || process.env.NODE_ENV !== "production";

export async function sendLink(to: string, subject: string, email: ActionEmail): Promise<boolean> {
    if (!mailConfigured()) {
        if (process.env.NODE_ENV === "production") return false;
        console.info(`[auth] ${subject} (no mail provider, link shown here only): ${email.url}`);
        return true;
    }
    // Images must come from a public address, which a link to localhost is not.
    const siteUrl = process.env.NEXT_PUBLIC_APP_URL || new URL(email.url).origin;
    return sendMail({ to, subject, html: renderActionEmail({ ...email, to, siteUrl }) });
}

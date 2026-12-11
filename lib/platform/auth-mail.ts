import { SignJWT, jwtVerify } from "jose";
import { authSecret } from "@/lib/demo-auth";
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

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

export async function sendLink(to: string, subject: string, intro: string, button: string, url: string, note: string): Promise<boolean> {
    if (!mailConfigured()) {
        if (process.env.NODE_ENV === "production") return false;
        console.info(`[auth] ${subject} (no mail provider, link shown here only): ${url}`);
        return true;
    }
    return sendMail({
        to,
        subject,
        html: `<div style="font-family:Arial,sans-serif;font-size:14px;line-height:1.6;color:#111">
<p>${esc(intro)}</p>
<p><a href="${esc(url)}" style="display:inline-block;background:#1D5BD6;color:#fff;text-decoration:none;padding:10px 18px;border-radius:8px">${esc(button)}</a></p>
<p style="color:#666">${esc(note)}</p>
<p style="color:#666;word-break:break-all">${esc(url)}</p></div>`,
    });
}

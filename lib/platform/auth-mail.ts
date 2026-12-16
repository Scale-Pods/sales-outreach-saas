import { SignJWT, jwtVerify } from "jose";
import { getAuthSecret } from "@/lib/demo-auth";
import { renderActionEmail, type ActionEmail } from "./email-template";
import { directPlatformMailConfigured, sendMailDetailed } from "./mailer";

/** Links that prove someone owns an email address (confirm a new account, reset a password). */
type Purpose = "verify-email" | "password-reset";

export async function signLink(purpose: Purpose, claims: Record<string, string>, expiresIn: string) {
  return new SignJWT({ ...claims, purpose })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime(expiresIn)
    .sign(getAuthSecret());
}

export async function readLink(purpose: Purpose, token: string): Promise<Record<string, string> | null> {
  try {
    const { payload } = await jwtVerify(token, getAuthSecret());
    return payload.purpose === purpose ? (payload as Record<string, string>) : null;
  } catch {
    return null;
  }
}

/** Auth/verification links must NEVER route through third-party alert webhooks. */
export const canDeliverLinks = () =>
  directPlatformMailConfigured() || process.env.NODE_ENV !== "production";

export async function sendLink(to: string, subject: string, email: ActionEmail): Promise<boolean> {
  if (!directPlatformMailConfigured()) {
    if (process.env.NODE_ENV === "production") return false;
    // Security: never write live reset or verification URLs/tokens to server logs.
    console.info(`[auth] ${subject} generated (no direct mail provider in non-prod; token redacted)`);
    return true;
  }
  // Images must come from a public address, which a link to localhost is not.
  const siteUrl = process.env.NEXT_PUBLIC_APP_URL || new URL(email.url).origin;
  const res = await sendMailDetailed({
    to,
    subject,
    html: renderActionEmail({ ...email, to, siteUrl }),
    purpose: "auth",
  });
  return res.ok;
}

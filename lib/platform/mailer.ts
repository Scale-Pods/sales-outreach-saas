import nodemailer from "nodemailer";
import type { Transporter } from "nodemailer";

/**
 * Platform e-mail (server only), shared by every channel: lead alerts after call analysis,
 * support tickets and engine error alerts. Plain SMTP, e.g. Gmail with an app password:
 *   SMTP_HOST=smtp.gmail.com  SMTP_PORT=465  SMTP_USER=you@domain  SMTP_PASS=<app password>
 *   MAIL_FROM=alerts@domain   (optional, defaults to SMTP_USER)
 * Not configured → sendMail returns false and nothing is sent.
 */
let transporter: Transporter | null = null;

export const mailConfigured = () => !!(process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS);

function transport() {
    if (transporter) return transporter;
    const port = Number(process.env.SMTP_PORT || 465);
    transporter = nodemailer.createTransport({
        host: process.env.SMTP_HOST,
        port,
        secure: port === 465,
        auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
        pool: true,
        maxConnections: 3,
    });
    return transporter;
}

export async function sendMail(m: { to: string | string[]; subject: string; html: string; replyTo?: string; fromName?: string }): Promise<boolean> {
    if (!mailConfigured()) return false;
    const to = (Array.isArray(m.to) ? m.to : m.to.split(",")).map((x) => x.trim()).filter(Boolean);
    if (!to.length) return false;
    const from = process.env.MAIL_FROM || process.env.SMTP_USER!;
    try {
        await transport().sendMail({ from: m.fromName ? `"${m.fromName.replace(/"/g, "")}" <${from}>` : from, to, subject: m.subject, html: m.html, replyTo: m.replyTo });
        return true;
    } catch (e) {
        console.error("[mailer]", (e as Error).message);
        return false;
    }
}

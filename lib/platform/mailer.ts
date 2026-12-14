import nodemailer from "nodemailer";
import type { Transporter } from "nodemailer";

/**
 * Platform e-mail (server only), shared by every channel: lead alerts after call analysis,
 * support tickets and engine error alerts.
 *
 * Sent through Amazon SES over SMTP only: SES_HOST_URL, SES_HOST_PORT, SMTP_USER_NAME, SMTP_PASSWORD
 * and SYSTEM_MAIL_FROM (the sender, verified in SES; e.g. automation@scalepods.co).
 * Not configured → sendMail returns false and nothing is sent.
 */
let transporter: Transporter | null = null;

const smtpConfigured = () => !!(process.env.SES_HOST_URL && process.env.SMTP_USER_NAME && process.env.SMTP_PASSWORD && process.env.SYSTEM_MAIL_FROM);
export const mailConfigured = () => smtpConfigured();

function transport() {
    if (transporter) return transporter;
    const port = Number(process.env.SES_HOST_PORT || 587);
    transporter = nodemailer.createTransport({
        host: process.env.SES_HOST_URL,
        port,
        secure: port === 465,
        requireTLS: port !== 465, // never send the password or a sign-in link unencrypted
        auth: { user: process.env.SMTP_USER_NAME, pass: process.env.SMTP_PASSWORD },
        pool: true,
        maxConnections: 3,
    });
    return transporter;
}

type Mail = { to: string | string[]; subject: string; html: string; replyTo?: string; fromName?: string };

export async function sendMail(m: Mail): Promise<boolean> {
    if (!mailConfigured()) return false;
    const to = (Array.isArray(m.to) ? m.to : m.to.split(",")).map((x) => x.trim()).filter(Boolean);
    if (!to.length) return false;
    const from = process.env.SYSTEM_MAIL_FROM!;
    try {
        await transport().sendMail({ from: `"${(m.fromName || "ScalePods").replace(/"/g, "")}" <${from}>`, to, subject: m.subject, html: m.html, replyTo: m.replyTo });
        return true;
    } catch (e) {
        console.error("[mailer]", (e as Error).message);
        return false;
    }
}

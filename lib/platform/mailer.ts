import nodemailer from "nodemailer";
import type { Transporter } from "nodemailer";

/**
 * Platform e-mail (server only), shared by every channel: lead alerts after call analysis,
 * support tickets and engine error alerts.
 *
 * Two ways to send, first one configured wins:
 *  1. Amazon SES over SMTP: SES_HOST_URL, SES_HOST_PORT, SMTP_USER_NAME, SMTP_PASSWORD and
 *     SYSTEM_MAIL_FROM (the sender, verified in SES; e.g. automation@scalepods.co).
 *  2. EMAIL_WEBHOOK_URL, only when SES is not set: the old n8n "ScalePods SaaS — Send Email (app mailer)"
 *     workflow (glYuUfq8lFggqBWZ). It sends from whatever Gmail account n8n is connected to. It receives
 *     {to, subject, html, fromName?, replyTo?} with the x-scalepods-secret header (VOICE_WEBHOOK_SECRET).
 * Nothing configured → sendMail returns false and nothing is sent.
 */
let transporter: Transporter | null = null;

const webhookUrl = () => (process.env.EMAIL_WEBHOOK_URL || "").trim();
const smtpConfigured = () => !!(process.env.SES_HOST_URL && process.env.SMTP_USER_NAME && process.env.SMTP_PASSWORD && process.env.SYSTEM_MAIL_FROM);
export const mailConfigured = () => !!webhookUrl() || smtpConfigured();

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

async function viaWebhook(url: string, to: string[], m: Mail): Promise<boolean> {
    const secret = process.env.VOICE_WEBHOOK_SECRET || process.env.N8N_VOICE_WEBHOOK_SECRET || "";
    for (let attempt = 1; attempt <= 2; attempt++) {
        try {
            const r = await fetch(url, {
                method: "POST",
                headers: { "Content-Type": "application/json", ...(secret ? { "x-scalepods-secret": secret } : {}) },
                body: JSON.stringify({ to, subject: m.subject, html: m.html, fromName: m.fromName || "ScalePods", replyTo: m.replyTo || "" }),
                signal: AbortSignal.timeout(20_000),
            });
            if (r.ok) return true;
            console.error("[mailer] webhook", r.status, (await r.text().catch(() => "")).slice(0, 200));
            if (r.status < 500) return false;
        } catch (e) {
            console.error("[mailer] webhook", (e as Error).message);
        }
    }
    return false;
}

export async function sendMail(m: Mail): Promise<boolean> {
    if (!mailConfigured()) return false;
    const to = (Array.isArray(m.to) ? m.to : m.to.split(",")).map((x) => x.trim()).filter(Boolean);
    if (!to.length) return false;
    if (!smtpConfigured()) return viaWebhook(webhookUrl(), to, m);
    const from = process.env.SYSTEM_MAIL_FROM!;
    try {
        await transport().sendMail({ from: `"${(m.fromName || "ScalePods").replace(/"/g, "")}" <${from}>`, to, subject: m.subject, html: m.html, replyTo: m.replyTo });
        return true;
    } catch (e) {
        console.error("[mailer]", (e as Error).message);
        return false;
    }
}

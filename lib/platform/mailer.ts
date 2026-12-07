import nodemailer from "nodemailer";
import type { Transporter } from "nodemailer";

/**
 * Platform e-mail (server only), shared by every channel: lead alerts after call analysis,
 * support tickets and engine error alerts.
 *
 * Two ways to send, first one configured wins:
 *  1. EMAIL_WEBHOOK_URL: the n8n "ScalePods SaaS — Send Email (app mailer)" workflow
 *     (glYuUfq8lFggqBWZ). It receives {to, subject, html, fromName?, replyTo?} with the
 *     x-scalepods-secret header (VOICE_WEBHOOK_SECRET) and sends through Gmail.
 *  2. SMTP: SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, MAIL_FROM (optional).
 * Nothing configured → sendMail returns false and nothing is sent.
 */
let transporter: Transporter | null = null;

const webhookUrl = () => (process.env.EMAIL_WEBHOOK_URL || "").trim();
const smtpConfigured = () => !!(process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS);
export const mailConfigured = () => !!webhookUrl() || smtpConfigured();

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
    const hook = webhookUrl();
    if (hook) return viaWebhook(hook, to, m);
    const from = process.env.MAIL_FROM || process.env.SMTP_USER!;
    try {
        await transport().sendMail({ from: m.fromName ? `"${m.fromName.replace(/"/g, "")}" <${from}>` : from, to, subject: m.subject, html: m.html, replyTo: m.replyTo });
        return true;
    } catch (e) {
        console.error("[mailer]", (e as Error).message);
        return false;
    }
}

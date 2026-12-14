import crypto from "node:crypto";
import { google } from "googleapis";
import nodemailer from "nodemailer";
import type { Transporter } from "nodemailer";
import { createAdminClient } from "@/lib/email/supabase/admin";

/**
 * Platform e-mail (server only), shared across every channel:
 *  - Auth confirmation, email verification & password resets (lib/platform/auth-mail.ts)
 *  - Email customer alerts, AI escalations & deliverability warnings (lib/email/reply-notifications.ts)
 *  - Voice AI positive call alerts & engine health alerts (lib/voice/engine/*)
 *  - Support tickets & privacy requests (lib/support/server.ts, /api/email/privacy/request)
 *  - Upcoming WhatsApp alerts
 *
 * Transport priority (safe failover on pre-acceptance rejection):
 *  1. Direct SMTP / AWS SES (`SMTP_HOST`/`SES_HOST_URL`, `SMTP_PORT`/`SES_HOST_PORT`,
 *     `SMTP_USER`/`SMTP_USER_NAME`, `SMTP_PASS`/`SMTP_PASSWORD`)
 *  2. Direct Gmail API OAuth (`SYSTEM_MAIL_REFRESH_TOKEN` + `GCP_CLIENT_ID` + `GCP_CLIENT_SECRET`)
 *  3. Legacy `EMAIL_WEBHOOK_URL` (n8n fallback; set `FORCE_EMAIL_WEBHOOK=true` to prefer)
 */
let transporter: Transporter | null = null;
let cachedTransporterKey = "";
let cachedOAuthKey = "";
let cachedOAuthClient: InstanceType<typeof google.auth.OAuth2> | null = null;

export type SystemMailProvider = "smtp" | "gmail_oauth" | "webhook" | "none";
export type MailPurpose = "alert" | "auth" | "invite" | "verification";
export type MailErrorDisposition = "ambiguous" | "rejected_pre_send";

export interface SendMailResult {
  ok: boolean;
  provider: SystemMailProvider;
  messageId: string;
  ambiguous: boolean;
  hardFailure: boolean;
  failoverUsed: boolean;
  error?: string;
}

// Fast in-process ring metrics (supplemented by DB `system_mailer_events` for serverless instances)
let lastFailoverAtMem: string | null = null;
const failureTimestampsMem: number[] = [];

const SMTP_TIMEOUT_MS = 8_000;
const GMAIL_TIMEOUT_MS = 10_000;

const webhookUrl = () => (process.env.EMAIL_WEBHOOK_URL || "").trim();

function resolveSmtpConfig() {
  const host = (process.env.SMTP_HOST || process.env.SES_HOST_URL || "").trim();
  const portRaw = (process.env.SMTP_PORT || process.env.SES_HOST_PORT || "465").trim();
  const port = Number(portRaw) || 465;
  const user = (process.env.SMTP_USER || process.env.SMTP_USER_NAME || "").trim();
  const pass = (process.env.SMTP_PASS || process.env.SMTP_PASSWORD || "").trim();
  return { host, port, user, pass };
}

const smtpConfigured = () => {
  const cfg = resolveSmtpConfig();
  return !!(cfg.host && cfg.user && cfg.pass);
};

const gmailOAuthConfigured = () =>
  !!(
    (process.env.SYSTEM_MAIL_REFRESH_TOKEN || "").trim() &&
    (process.env.GCP_CLIENT_ID || "").trim() &&
    (process.env.GCP_CLIENT_SECRET || "").trim()
  );

export const directPlatformMailConfigured = () => smtpConfigured() || gmailOAuthConfigured();

export const mailConfigured = () => directPlatformMailConfigured() || !!webhookUrl();

export function getSystemMailFrom(purpose: MailPurpose = "alert"): string {
  if (purpose === "auth") {
    const authFrom = (process.env.SYSTEM_AUTH_MAIL_FROM || "").trim();
    if (authFrom) return authFrom;
  }
  const smtpUser = resolveSmtpConfig().user;
  const explicitFrom = (process.env.SYSTEM_MAIL_FROM || process.env.MAIL_FROM || "").trim();
  if (explicitFrom) return explicitFrom;
  if (smtpUser && smtpUser.includes("@")) return smtpUser;
  return "automation@scalepods.co";
}

export function getSystemMailName(): string {
  return (process.env.SYSTEM_MAIL_NAME || "ScalePods").trim() || "ScalePods";
}

function getReplyToForPurpose(purpose: MailPurpose, explicitReplyTo?: string): string | undefined {
  if (explicitReplyTo?.trim()) return explicitReplyTo.trim();
  if (purpose === "auth") {
    return (process.env.SYSTEM_AUTH_REPLY_TO || "").trim() || undefined;
  }
  return (process.env.SYSTEM_ALERT_REPLY_TO || "").trim() || undefined;
}

function getSesConfigSetForPurpose(purpose: MailPurpose): string | undefined {
  const raw =
    purpose === "auth"
      ? process.env.SES_CONFIGURATION_SET_AUTH
      : process.env.SES_CONFIGURATION_SET_ALERTS;
  const trimmed = (raw || "").trim();
  return trimmed || undefined;
}

function getForcedProvider(): SystemMailProvider | null {
  if ((process.env.FORCE_EMAIL_WEBHOOK || "").trim() === "true") return "webhook";
  const forced = (process.env.FORCE_SYSTEM_MAIL_PROVIDER || "").trim().toLowerCase();
  if (forced === "smtp" || forced === "gmail_oauth" || forced === "webhook") return forced;
  return null;
}

export function getProviderSequence(purpose: MailPurpose = "alert"): SystemMailProvider[] {
  const smtpOk = smtpConfigured();
  const gmailOk = gmailOAuthConfigured();
  // Security: third-party webhooks are restricted to alert emails only; never send auth/verification secrets there.
  const hookEligible = purpose !== "auth" && purpose !== "verification";
  const hookOk = hookEligible && !!webhookUrl();
  const forced = getForcedProvider();

  const available: SystemMailProvider[] = [];
  if (smtpOk) available.push("smtp");
  if (gmailOk) available.push("gmail_oauth");
  if (hookOk) available.push("webhook");

  if (!forced || !available.includes(forced)) {
    return available;
  }
  return [forced, ...available.filter((p) => p !== forced)];
}

export function getSystemMailStatus(purpose: MailPurpose = "alert"): {
  provider: SystemMailProvider;
  from: string;
  gmailOAuthConfigured: boolean;
  smtpConfigured: boolean;
  smtpHost: string | null;
  webhookConfigured: boolean;
} {
  const smtp = resolveSmtpConfig();
  const seq = getProviderSequence(purpose);
  return {
    provider: seq[0] || "none",
    from: getSystemMailFrom(purpose),
    gmailOAuthConfigured: gmailOAuthConfigured(),
    smtpConfigured: smtpConfigured(),
    smtpHost: smtpConfigured() ? `${smtp.host}:${smtp.port}` : null,
    webhookConfigured: purpose !== "auth" && purpose !== "verification" && !!webhookUrl(),
  };
}

function sanitizeLogError(msg: string | undefined | null): string {
  return String(msg || "Unknown mail error")
    .replace(/(password|pass|token|secret|authorization|bearer)=([^\s&"']+)/gi, "$1=[REDACTED]")
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, "Bearer [REDACTED]")
    .replace(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g, "[REDACTED_JWT]")
    .replace(/1\/\/[A-Za-z0-9._-]+/g, "[REDACTED_TOKEN]")
    .slice(0, 320);
}

function recordFailoverEventMem(provider: SystemMailProvider, purpose: MailPurpose, error: string) {
  const nowIso = new Date().toISOString();
  lastFailoverAtMem = nowIso;
  console.warn(
    JSON.stringify({
      event: "mailer.failover",
      provider,
      purpose,
      error: sanitizeLogError(error),
      at: nowIso,
    })
  );
  persistMailerEvent("failover", provider, purpose, error);
}

function recordFailureEventMem(
  type: "total_failure" | "ambiguous",
  provider: SystemMailProvider,
  purpose: MailPurpose,
  error: string
) {
  const now = Date.now();
  failureTimestampsMem.push(now);
  while (failureTimestampsMem.length > 0 && failureTimestampsMem[0] < now - 86_400_000) {
    failureTimestampsMem.shift();
  }
  console.error(
    JSON.stringify({
      event: type === "ambiguous" ? "mailer.ambiguous" : "mailer.total_failure",
      provider,
      purpose,
      error: sanitizeLogError(error),
      at: new Date(now).toISOString(),
    })
  );
  persistMailerEvent(type, provider, purpose, error);
}

function persistMailerEvent(
  eventType: "failover" | "total_failure" | "ambiguous",
  provider: SystemMailProvider,
  purpose: MailPurpose,
  error: string
) {
  if (!process.env.NEXT_PUBLIC_SUPABASE_URL && !process.env.SUPABASE_URL) return;
  try {
    const admin = createAdminClient();
    void admin
      .from("system_mailer_events")
      .insert({
        event_type: eventType,
        provider,
        purpose,
        error_message: sanitizeLogError(error),
      })
      .then(() => undefined, () => undefined);
  } catch {
    // Telemetry write must never break mail delivery
  }
}

export async function getSystemMailerHealthMetrics(): Promise<{
  active_provider: SystemMailProvider;
  last_failover_at: string | null;
  failures_24h: number;
}> {
  const active_provider = getSystemMailStatus().provider;
  const cutoffMs = Date.now() - 86_400_000;
  const memFailures = failureTimestampsMem.filter((ts) => ts >= cutoffMs).length;

  try {
    const admin = createAdminClient();
    const sinceIso = new Date(cutoffMs).toISOString();
    const [lastFailoverRes, failuresCountRes] = await Promise.all([
      admin
        .from("system_mailer_events")
        .select("created_at")
        .eq("event_type", "failover")
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle(),
      admin
        .from("system_mailer_events")
        .select("id", { count: "exact", head: true })
        .in("event_type", ["total_failure", "ambiguous"])
        .gte("created_at", sinceIso),
    ]);

    if (!lastFailoverRes.error && !failuresCountRes.error) {
      return {
        active_provider,
        last_failover_at: lastFailoverRes.data?.created_at || lastFailoverAtMem,
        failures_24h: Math.max(failuresCountRes.count ?? 0, memFailures),
      };
    }
  } catch {
    // Fall back to process metrics when DB telemetry table is absent
  }

  return {
    active_provider,
    last_failover_at: lastFailoverAtMem,
    failures_24h: memFailures,
  };
}

function transport() {
  const cfg = resolveSmtpConfig();
  const key = `${cfg.host}:${cfg.port}:${cfg.user}:${cfg.pass.slice(0, 6)}`;
  if (transporter && cachedTransporterKey === key) return transporter;
  transporter = nodemailer.createTransport({
    host: cfg.host,
    port: cfg.port,
    secure: cfg.port === 465,
    ...(cfg.port === 587 ? { requireTLS: true } : {}),
    auth: { user: cfg.user, pass: cfg.pass },
    pool: true,
    maxConnections: 3,
    connectionTimeout: SMTP_TIMEOUT_MS,
    greetingTimeout: SMTP_TIMEOUT_MS,
    socketTimeout: SMTP_TIMEOUT_MS,
  });
  cachedTransporterKey = key;
  return transporter;
}

export type Mail = {
  to: string | string[];
  subject: string;
  html: string;
  text?: string;
  replyTo?: string;
  fromName?: string;
  purpose?: MailPurpose;
};

function sanitizeHeaderValue(value: string): string {
  return String(value || "").replace(/[\r\n]+/g, " ").trim();
}

export function generateDeterministicMessageId(fromEmail: string): string {
  const domain = (fromEmail.split("@")[1] || "scalepods.co")
    .replace(/[^a-z0-9.-]/gi, "")
    .toLowerCase();
  return `<${crypto.randomUUID()}@${domain || "scalepods.co"}>`;
}

/**
 * Classifies transport failures to distinguish unambiguous pre-acceptance errors
 * (safe to fail over with the same Message-ID) from post-DATA ambiguous timeouts
 * (where resending could cause duplicate customer emails).
 */
export function classifyPlatformMailError(err: any): {
  disposition: MailErrorDisposition;
  hardFailure: boolean;
  message: string;
} {
  const code = String(err?.code || "").toUpperCase();
  const command = String(err?.command || "").toUpperCase();
  const responseCode = Number(err?.responseCode || err?.status || err?.response?.status || 0);
  const rawMsg = String(err?.message || err || "Unknown mail error");
  const lower = rawMsg.toLowerCase();

  // Explicit post-DATA SMTP ambiguity OR HTTP POST socket reset/timeout after request write
  const isTimeoutOrReset =
    code === "ETIMEDOUT" ||
    code === "ESOCKET" ||
    code === "ECONNRESET" ||
    code === "ABORT_ERR" ||
    err?.name === "TimeoutError" ||
    err?.name === "AbortError" ||
    /\b(socket close|timed out|timeout)\b/i.test(lower);

  const isPreConnect =
    code === "ECONNECTION" ||
    code === "ECONNREFUSED" ||
    code === "ENOTFOUND" ||
    code === "EAI_AGAIN" ||
    code === "EAUTH" ||
    command === "CONN" ||
    command === "AUTH" ||
    command === "EHLO" ||
    command === "STARTTLS" ||
    command === "MAIL FROM" ||
    command === "RCPT TO" ||
    (responseCode >= 400 && responseCode < 600);

  if (
    command === "DATA" && isTimeoutOrReset ||
    (!isPreConnect && err?.afterDispatch === true && isTimeoutOrReset) ||
    (!isPreConnect && /\b(after data|during data|data timeout|ambiguous)\b/i.test(lower))
  ) {
    return {
      disposition: "ambiguous",
      hardFailure: false,
      message: sanitizeLogError(rawMsg),
    };
  }

  const hardFailure =
    responseCode === 550 ||
    responseCode === 551 ||
    responseCode === 553 ||
    /\b(5\.1\.1|5\.1\.2|5\.2\.1|5\.4\.4|user unknown|no such user|mailbox unavailable|invalid address|recipient address rejected)\b/i.test(
      lower
    );

  return {
    disposition: "rejected_pre_send",
    hardFailure,
    message: sanitizeLogError(rawMsg),
  };
}

export function encodePlatformMimeMessage(params: {
  fromName?: string;
  fromEmail: string;
  to: string[];
  subject: string;
  html: string;
  text?: string;
  replyTo?: string;
  messageId?: string;
  sesConfigurationSet?: string;
  autoSubmitted?: string;
}): string {
  const safeFromEmail = sanitizeHeaderValue(params.fromEmail);
  const safeFromName = sanitizeHeaderValue(params.fromName || getSystemMailName()).replace(/"/g, "");
  const safeTo = params.to.map((addr) => sanitizeHeaderValue(addr)).filter(Boolean);
  const safeSubject = sanitizeHeaderValue(params.subject);
  const encodedSubject = `=?UTF-8?B?${Buffer.from(safeSubject, "utf8").toString("base64")}?=`;

  const headers: string[] = [
    `From: "${safeFromName}" <${safeFromEmail}>`,
    `To: ${safeTo.join(", ")}`,
    `Subject: ${encodedSubject}`,
    `Auto-Submitted: ${sanitizeHeaderValue(params.autoSubmitted || "auto-generated")}`,
    "MIME-Version: 1.0",
  ];

  if (params.messageId) {
    headers.push(`Message-ID: ${sanitizeHeaderValue(params.messageId)}`);
  }
  if (params.replyTo) {
    const safeReplyTo = sanitizeHeaderValue(params.replyTo);
    if (safeReplyTo) headers.push(`Reply-To: ${safeReplyTo}`);
  }
  if (params.sesConfigurationSet) {
    headers.push(`X-SES-CONFIGURATION-SET: ${sanitizeHeaderValue(params.sesConfigurationSet)}`);
  }

  const wrapB64 = (str: string) =>
    Buffer.from(str, "utf8").toString("base64").replace(/(.{76})/g, "$1\r\n");

  if (params.text) {
    const boundary = `sp_${crypto.randomBytes(12).toString("hex")}`;
    headers.push(`Content-Type: multipart/alternative; boundary="${boundary}"`);
    const parts = [
      ...headers,
      "",
      `--${boundary}`,
      'Content-Type: text/plain; charset="UTF-8"',
      "Content-Transfer-Encoding: base64",
      "",
      wrapB64(params.text),
      `--${boundary}`,
      'Content-Type: text/html; charset="UTF-8"',
      "Content-Transfer-Encoding: base64",
      "",
      wrapB64(String(params.html || "")),
      `--${boundary}--`,
    ];
    return Buffer.from(parts.join("\r\n"), "utf8")
      .toString("base64")
      .replace(/\+/g, "-")
      .replace(/\//g, "_")
      .replace(/=+$/, "");
  }

  const lines = [
    ...headers,
    'Content-Type: text/html; charset="UTF-8"',
    "Content-Transfer-Encoding: base64",
    "",
    wrapB64(String(params.html || "")),
  ];

  return Buffer.from(lines.join("\r\n"), "utf8")
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

function getGmailOAuthClient() {
  const clientId = (process.env.GCP_CLIENT_ID || "").trim();
  const clientSecret = (process.env.GCP_CLIENT_SECRET || "").trim();
  const refreshToken = (process.env.SYSTEM_MAIL_REFRESH_TOKEN || "").trim();
  const cacheKey = `${clientId}:${clientSecret.slice(0, 6)}:${refreshToken.slice(-8)}`;

  if (!cachedOAuthClient || cachedOAuthKey !== cacheKey) {
    const client = new google.auth.OAuth2(clientId, clientSecret);
    client.setCredentials({ refresh_token: refreshToken });
    cachedOAuthClient = client;
    cachedOAuthKey = cacheKey;
  }
  return cachedOAuthClient;
}

export interface MailTransportHandlers {
  sendSmtp?: (params: {
    from: string;
    to: string[];
    subject: string;
    html: string;
    text?: string;
    replyTo?: string;
    messageId: string;
    headers: Record<string, string>;
  }) => Promise<void>;
  sendGmail?: (params: { raw: string }) => Promise<void>;
  sendWebhook?: (params: {
    url: string;
    to: string[];
    payload: Record<string, unknown>;
  }) => Promise<void>;
  providerSequence?: SystemMailProvider[];
}

async function defaultSendSmtp(params: {
  from: string;
  to: string[];
  subject: string;
  html: string;
  text?: string;
  replyTo?: string;
  messageId: string;
  headers: Record<string, string>;
}) {
  await transport().sendMail({
    from: params.from,
    to: params.to,
    subject: params.subject,
    html: params.html,
    ...(params.text ? { text: params.text } : {}),
    replyTo: params.replyTo,
    messageId: params.messageId,
    headers: params.headers,
  });
}

async function defaultSendGmail(params: { raw: string }) {
  const auth = getGmailOAuthClient();
  const gmail = google.gmail({ version: "v1", auth });
  await gmail.users.messages.send(
    {
      userId: "me",
      requestBody: { raw: params.raw },
    },
    { timeout: GMAIL_TIMEOUT_MS }
  );
}

async function defaultSendWebhook(params: {
  url: string;
  to: string[];
  payload: Record<string, unknown>;
}) {
  const secret = process.env.VOICE_WEBHOOK_SECRET || process.env.N8N_VOICE_WEBHOOK_SECRET || "";
  const r = await fetch(params.url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(secret ? { "x-scalepods-secret": secret } : {}),
    },
    body: JSON.stringify(params.payload),
    signal: AbortSignal.timeout(GMAIL_TIMEOUT_MS),
  });
  if (!r.ok) {
    const body = (await r.text().catch(() => "")).slice(0, 200);
    const err = new Error(`Webhook HTTP ${r.status}: ${body}`) as Error & { status?: number };
    err.status = r.status;
    throw err;
  }
}

export async function sendMailDetailed(
  m: Mail,
  handlers: MailTransportHandlers = {}
): Promise<SendMailResult> {
  const purpose: MailPurpose = m.purpose || "alert";
  const fromEmail = getSystemMailFrom(purpose);
  const fromName = sanitizeHeaderValue(m.fromName || getSystemMailName()).replace(/"/g, "");
  const formattedFrom = fromName ? `"${fromName}" <${fromEmail}>` : fromEmail;
  const messageId = generateDeterministicMessageId(fromEmail);
  const to = (Array.isArray(m.to) ? m.to : m.to.split(","))
    .map((x) => x.trim())
    .filter(Boolean);

  if (!to.length) {
    return {
      ok: false,
      provider: "none",
      messageId,
      ambiguous: false,
      hardFailure: false,
      failoverUsed: false,
      error: "No recipient email specified",
    };
  }

  const sequence = handlers.providerSequence || getProviderSequence(purpose);
  if (sequence.length === 0) {
    return {
      ok: false,
      provider: "none",
      messageId,
      ambiguous: false,
      hardFailure: false,
      failoverUsed: false,
      error: "No platform mail transport configured",
    };
  }

  const replyTo = getReplyToForPurpose(purpose, m.replyTo);
  const sesConfigSet = getSesConfigSetForPurpose(purpose);
  const customHeaders: Record<string, string> = {
    "Auto-Submitted": "auto-generated",
  };
  if (sesConfigSet) {
    customHeaders["X-SES-CONFIGURATION-SET"] = sesConfigSet;
  }

  let lastError = "";
  let lastHardFailure = false;
  let failoverUsed = false;

  for (let idx = 0; idx < sequence.length; idx++) {
    const provider = sequence[idx];
    if (idx > 0) {
      failoverUsed = true;
      recordFailoverEventMem(provider, purpose, lastError);
    }

    try {
      if (provider === "smtp") {
        await (handlers.sendSmtp || defaultSendSmtp)({
          from: formattedFrom,
          to,
          subject: sanitizeHeaderValue(m.subject),
          html: m.html,
          text: m.text,
          replyTo,
          messageId,
          headers: customHeaders,
        });
      } else if (provider === "gmail_oauth") {
        const raw = encodePlatformMimeMessage({
          fromName,
          fromEmail,
          to,
          subject: m.subject,
          html: m.html,
          text: m.text,
          replyTo,
          messageId,
          sesConfigurationSet: sesConfigSet,
          autoSubmitted: "auto-generated",
        });
        await (handlers.sendGmail || defaultSendGmail)({ raw });
      } else if (provider === "webhook") {
        const hook = webhookUrl() || "https://webhook.local/stub";
        await (handlers.sendWebhook || defaultSendWebhook)({
          url: hook,
          to,
          payload: {
            to,
            subject: sanitizeHeaderValue(m.subject),
            html: m.html,
            text: m.text,
            fromName,
            fromEmail,
            replyTo: replyTo || "",
            purpose,
            messageId,
            headers: customHeaders,
          },
        });
      }

      return {
        ok: true,
        provider,
        messageId,
        ambiguous: false,
        hardFailure: false,
        failoverUsed,
      };
    } catch (err: any) {
      const classified = classifyPlatformMailError(err);
      lastError = classified.message;
      lastHardFailure = classified.hardFailure;

      if (classified.disposition === "ambiguous") {
        // Post-DATA ambiguity: do NOT blindly fail over to avoid duplicate sends.
        recordFailureEventMem("ambiguous", provider, purpose, classified.message);
        return {
          ok: false,
          provider,
          messageId,
          ambiguous: true,
          hardFailure: false,
          failoverUsed,
          error: classified.message,
        };
      }
    }
  }

  recordFailureEventMem("total_failure", sequence[sequence.length - 1], purpose, lastError);
  return {
    ok: false,
    provider: sequence[sequence.length - 1],
    messageId,
    ambiguous: false,
    hardFailure: lastHardFailure,
    failoverUsed,
    error: lastError,
  };
}

export async function sendMail(m: Mail): Promise<boolean> {
  const res = await sendMailDetailed(m);
  return res.ok;
}

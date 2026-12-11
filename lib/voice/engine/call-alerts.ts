import { sendMail } from "@/lib/platform/mailer";
import { planFor } from "@/lib/platform/plan";
import type { AnalysisRequest, AnalysisResult } from "./call-analysis";
import type { Runtime } from "./call-events";
import { esc, httpJson } from "./shared";

/**
 * After a call is analysed (same three branches as the n8n workflow, all optional per workspace):
 *  - positive call + alert webhook set  → POST call.positive to the workspace's webhook
 *  - CRM webhook set                     → POST call.analyzed with the full result
 *  - alert e-mails set                   → e-mail when the lead status is one of the chosen
 *                                          stages (or, if none are chosen, when the call is positive)
 */
export async function sendCallAlerts(req: AnalysisRequest, r: AnalysisResult, rt: Runtime) {
    // webhooks and e-mail alerts are plan features; if the plan can't be read, send rather than lose a hot lead
    const limits = (await planFor(req.workspace_id).catch(() => null))?.limits;
    const cfg = limits && !limits.integrations ? { ...req.config, alert_webhook_url: null, crm_webhook_url: null } : req.config;
    const s = rt.settings || {};
    const jobs: Promise<unknown>[] = [];

    if (r.is_positive && cfg.alert_webhook_url) {
        jobs.push(
            httpJson(cfg.alert_webhook_url, {
                method: "POST",
                timeoutMs: 15_000,
                body: {
                    event: "call.positive",
                    call_id: r.call_id,
                    customer_name: req.customer_name,
                    customer_phone: req.customer_phone,
                    sentiment: r.sentiment,
                    lead_status: r.lead_status,
                    note: r.note,
                    next_action: r.next_action,
                    appointment_time: r.appointment_time,
                    recording_url: req.recording_url,
                    interest_score: r.interest_score,
                },
            }),
        );
    }
    if (cfg.crm_webhook_url) {
        jobs.push(
            httpJson(cfg.crm_webhook_url, {
                method: "POST",
                timeoutMs: 15_000,
                body: { event: "call.analyzed", customer_name: req.customer_name, customer_phone: req.customer_phone, recording_url: req.recording_url, duration_seconds: req.duration_seconds, ...r },
            }),
        );
    }
    const emails: string[] = (!limits || limits.customAnalysis) && Array.isArray(s.alert_emails) ? s.alert_emails : [];
    const stages: string[] = Array.isArray(s.alert_statuses) ? s.alert_statuses : [];
    if (emails.length && (stages.length ? stages.includes(r.lead_status) : r.is_positive === true)) {
        jobs.push(
            sendMail({
                to: emails,
                fromName: "ScalePods",
                subject: `🔥 ${r.lead_status || "Positive call"}: ${req.customer_name || req.customer_phone || "a lead"} · ${rt.company || "ScalePods"}`,
                html: leadAlertHtml(req, r, rt.company || ""),
            }),
        );
    }
    await Promise.allSettled(jobs);
}

function leadAlertHtml(req: AnalysisRequest, r: AnalysisResult, company: string) {
    const row = (k: string, v: string) => `<tr><td style="padding:6px 0;color:#6B7280;width:140px">${k}</td><td style="padding:6px 0">${v}</td></tr>`;
    return `<div style="font-family:Arial,Helvetica,sans-serif;background:#F5F7FA;padding:24px"><div style="max-width:560px;margin:0 auto;background:#ffffff;border-radius:14px;padding:28px;border:1px solid #E5E7EB"><p style="margin:0 0 4px;font-size:12px;letter-spacing:.08em;text-transform:uppercase;color:#7C3AED;font-weight:bold">New lead result · ${esc(company)}</p><h2 style="margin:0 0 16px;font-size:20px;color:#111827">${esc(r.lead_status || "Positive call")}: ${esc(req.customer_name || "Lead")}</h2><table style="width:100%;font-size:14px;color:#374151;border-collapse:collapse">${row("Phone", `<b>${esc(req.customer_phone || "—")}</b>`)}${row("Sentiment", esc(r.sentiment))}${row("Interest score", `${r.interest_score ?? "—"}/100`)}${row("Appointment", esc(r.appointment_time || "—"))}${row("Call length", `${Math.round(Number(req.duration_seconds) || 0)} s`)}</table><p style="margin:18px 0 6px;font-size:13px;font-weight:bold;color:#111827">What happened</p><div style="white-space:pre-line;font-size:14px;line-height:1.6;color:#374151;background:#F9FAFB;border-radius:10px;padding:12px 14px">${esc(r.note || "")}</div><p style="margin:18px 0 6px;font-size:13px;font-weight:bold;color:#111827">Next step</p><p style="margin:0;font-size:14px;color:#374151">${esc(r.next_action || "Follow up with the lead.")}</p>${req.recording_url ? `<p style="margin:18px 0 0"><a href="${esc(req.recording_url)}" style="background:#7C3AED;color:#fff;padding:10px 16px;border-radius:8px;text-decoration:none;font-weight:bold;font-size:14px">Listen to the call</a></p>` : ""}<p style="margin:22px 0 0;font-size:12px;color:#9CA3AF">Sent by ScalePods after AI call analysis. Change who gets these in Agent studio → your agent → Call analysis → E-mail alerts.</p></div></div>`;
}

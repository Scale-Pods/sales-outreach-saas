"use client";

import { emailFrameHtml, dedupeBrandHtml } from "@/lib/email-content";
import { EmailHtmlModal } from "@/components/dashboard/email-html-modal";
import { getDefaultRange } from "@/lib/date-defaults";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
    Search, Filter, ChevronDown, ChevronUp, ArrowRight, ArrowLeft, Reply} from "lucide-react";
import { FaEnvelope } from "react-icons/fa";
import { useState, useEffect, useRef, type ReactNode } from "react";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { format, subDays } from "date-fns";
import { DateRangePicker } from "@/components/ui/date-range-picker";
import { useData } from "@/context/DataContext";
import { SalesOSLoader } from "@/components/sales-os-loader";
import { coerceTimestamp, isPositiveEmailSentiment, isNegativeEmailSentiment } from "@/lib/outreach-types";
import type { OutreachLead } from "@/lib/outreach-types";
import { EmailBoardFilter } from "@/components/dashboard/email-board-filter";
import { boardOf, matchesBoard, boardLabel, type EmailBoardKey } from "@/lib/email-board";

const ITEMS_PER_PAGE = 10;

/** Clean up a raw (non-JSON) email body: drop a leading "Template:" label and a
 *  trailing embedded timestamp like "05-09-2026 13:49" that automation tools
 *  sometimes append after the signature. */
function cleanPlainBody(raw: string): string {
    let s = String(raw || "").trim();
    s = s.replace(/^\s*template\s*:\s*/i, "");
    s = s.replace(/\s+\d{1,2}-\d{1,2}-\d{4}\s+\d{1,2}:\d{2}\s*$/i, "");
    return s.trim();
}

/** Some rows store the body with LITERAL backslash-n / backslash-t / backslash-quote
 *  escape sequences (two characters: "\" + "n") instead of real newlines — a
 *  serialization artifact from however the value was originally written. Undo it
 *  so a stored HTML document is recognisable as HTML rather than escaped text. */
function unescapeLiteralSequences(s: string): string {
    if (!/\\[nt"]/.test(s)) return s;
    return s
        .replace(/\\r\\n|\\n/g, "\n")
        .replace(/\\t/g, "\t")
        .replace(/\\"/g, '"');
}

/** Escape a plain-text body and convert linebreaks/URLs, mirroring the
 *  received-page renderer so plain-text and HTML bodies look consistent. */
function textToHtml(text: string): string {
    const escaped = String(text)
        .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
        .replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1" target="_blank" rel="noopener noreferrer" style="color: var(--blue); text-decoration: underline;">$1</a>')
        .replace(/\n\n/g, "</p><p style='margin:0 0 10px'>")
        .replace(/\n/g, "<br/>");
    return `<p style="margin:0 0 10px">${escaped}</p>`;
}

/** Is this a full HTML document (our own branded email template) rather than
 *  a plain fragment? <head>/<style>/<html> injected into a plain <div> gets
 *  mangled by the browser, so these need their own document context. */
function isFullHtmlDocument(html: string): boolean {
    const head = html.trimStart().slice(0, 100).toLowerCase();
    return head.startsWith("<!doctype") || head.startsWith("<html");
}

function readFrameHeight(frame: HTMLIFrameElement | null): number | null {
    try {
        const doc = frame?.contentWindow?.document;
        return doc?.body ? doc.body.scrollHeight + 20 : null;
    } catch {
        return null;
    }
}

const PREVIEW_HEIGHT = 130;

/** Clipped, non-interactive preview strip. Clicking anywhere opens the full
 *  email in a modal. */
function EmailHtmlPreview({ html, onOpen }: { html: string; onOpen: () => void }) {
    const ref = useRef<HTMLIFrameElement>(null);
    const [naturalHeight, setNaturalHeight] = useState(500);

    return (
        <div
            onClick={onOpen}
            role="button"
            tabIndex={0}
            onKeyDown={e => { if (e.key === "Enter" || e.key === " ") onOpen(); }}
            style={{ position: "relative", height: PREVIEW_HEIGHT, overflow: "hidden", borderRadius: 8, cursor: "pointer" }}
        >
            <iframe
                ref={ref}
                srcDoc={emailFrameHtml(html)}
                onLoad={() => { const h = readFrameHeight(ref.current); if (h) setNaturalHeight(Math.min(1400, h)); }}
                title="Email preview"
                tabIndex={-1}
                style={{ width: "100%", height: naturalHeight, border: "none", background: "#fff", display: "block", pointerEvents: "none" }}
            />
            <div style={{ position: "absolute", inset: 0, background: "linear-gradient(to bottom, rgba(255,255,255,0) 0%, rgba(255,255,255,0.94) 88%)" }} />
            <div
                style={{
                    position: "absolute", bottom: 6, right: 8,
                    display: "flex", alignItems: "center", gap: 4,
                    fontSize: 11, fontWeight: 600, color: "var(--blue)",
                    background: "var(--bg-layer1)", padding: "2px 8px", borderRadius: 20,
                    border: "1px solid var(--hairline)",
                }}
            >
                View full email <ChevronDown style={{ width: 11, height: 11 }} />
            </div>
        </div>
    );
}

export default function SentEmailsPage() {
    const { leads: allLeads, loadingLeads } = useData();
    const [page, setPage] = useState(1);
    const [dateRange, setDateRange] = useState<any>(getDefaultRange());
    const [sentEmails, setSentEmails] = useState<any[]>([]);
    const loading = loadingLeads;
    const [searchQuery, setSearchQuery] = useState("");
    const [filters, setFilters] = useState({ sender: "all", type: "all" });
    const [board, setBoard] = useState<EmailBoardKey>("all");

    useEffect(() => {
        if (loadingLeads) return;
        const emails: any[] = [];

        (allLeads as OutreachLead[]).forEach((lead, leadIndex) => {
            const replied = lead.email_replied;
            const leadBoard = boardOf(lead);

            lead.email_slots.forEach(slot => {
                // email_N itself must be present — a _status/_sent_at with no content is not a sent email.
                if (slot.raw == null) return;
                const obj = slot.obj;
                const rawDate = coerceTimestamp(slot.sent_at) || coerceTimestamp(obj?.timestamp) || lead.created_at || null;

                let subject = obj?.subject || `Email ${slot.n}`;
                let fromAddr = obj?.from || lead.owner_email || lead.owner_name || "";
                let toAddr = obj?.to || lead.email || "";

                // Undo literal \n / \" escaping before deciding what kind of content this is —
                // a stored HTML document reads as escaped text otherwise and gets mis-detected.
                const rawUnescaped = unescapeLiteralSequences(String(slot.body || ""));
                const objBodyHtml = obj?.body_html ? unescapeLiteralSequences(String(obj.body_html)) : "";
                const objBodyText = obj?.body_text ? unescapeLiteralSequences(String(obj.body_text)) : "";

                let emailBody: string;
                if (objBodyHtml) {
                    emailBody = objBodyHtml;
                } else if (isFullHtmlDocument(rawUnescaped)) {
                    emailBody = rawUnescaped;
                } else {
                    const plainBody = objBodyText || (rawUnescaped ? cleanPlainBody(rawUnescaped) : "");
                    emailBody = plainBody ? textToHtml(plainBody) : "Email sent – no content stored.";
                }

                let sentDate: string | null = null;
                if (rawDate) { try { sentDate = format(new Date(rawDate), "MMM dd, yyyy • p"); } catch { } }

                emails.push({
                    id: `${lead.lead_id || `lead-${leadIndex}`}-email-${slot.n}`,
                    leadId: lead.lead_id || `lead-${leadIndex}`,
                    recipient: toAddr || lead.name || `Lead ${leadIndex + 1}`,
                    leadName: lead.name || lead.full_name || "",
                    board: leadBoard,
                    boardLabel: boardLabel(leadBoard),
                    sentiment: lead.email_sentiment || "",
                    leadStage: lead.lead_stage || "",
                    note: lead.email_note || "",
                    propertyType: lead.property_type || "",
                    propertyCategory: lead.property_category || "",
                    sender: fromAddr || "",
                    type: `Email ${slot.n}`,
                    typeNum: slot.n,
                    sentDate,
                    subject,
                    content: emailBody,
                    rawDate,
                    hasReplied: replied,
                    status: slot.status || obj?.status || "",
                    provider: obj?.provider || "",
                });
            });
        });

        emails.sort((a, b) => new Date(b.rawDate || 0).getTime() - new Date(a.rawDate || 0).getTime());
        setSentEmails(emails);
    }, [allLeads, loadingLeads]);

    const uniqueSenders = Array.from(new Set(sentEmails.map(e => e.sender).filter(Boolean))).sort();

    const handleFilterChange = (key: string, value: string) => {
        setFilters(prev => ({ ...prev, [key]: value }));
        setPage(1);
    };

    const filteredEmails = sentEmails.filter(email => {
        if (board !== "all" && email.board !== board) return false;
        if (searchQuery) {
            const q = searchQuery.toLowerCase();
            const haystack = [email.recipient, email.leadName, email.subject, email.propertyType, email.propertyCategory, email.content]
                .map((v: string) => String(v || "").toLowerCase());
            if (!haystack.some((h: string) => h.includes(q))) return false;
        }
        if (dateRange?.from) {
            const ed = email.rawDate ? new Date(email.rawDate) : null;
            if (!ed || isNaN(ed.getTime())) return false;
            const from = new Date(dateRange.from); from.setHours(0, 0, 0, 0);
            const to = dateRange.to ? new Date(dateRange.to) : new Date(from); to.setHours(23, 59, 59, 999);
            if (ed < from || ed > to) return false;
        }
        if (filters.sender !== "all" && email.sender !== filters.sender) return false;
        if (filters.type !== "all" && String(email.typeNum) !== filters.type) return false;
        return true;
    });

    const totalPages = Math.ceil(filteredEmails.length / ITEMS_PER_PAGE);
    const paginatedEmails = filteredEmails.slice((page - 1) * ITEMS_PER_PAGE, page * ITEMS_PER_PAGE);

    // Emails Sent = individual emails in view; sentiment is counted per unique lead
    // (not per email) so it matches the Email overview / analytics numbers.
    const metrics = (() => {
        const leadSentiment = new Map<string, { s: string; st: string }>();
        for (const e of filteredEmails) leadSentiment.set(String(e.leadId), { s: String(e.sentiment || ""), st: String((e as any).leadStage || "") });
        let pos = 0, neg = 0;
        leadSentiment.forEach(({ s, st }) => {
            if (isPositiveEmailSentiment(s, st)) pos++;
            if (isNegativeEmailSentiment(s, st)) neg++;
        });
        return { total: filteredEmails.length, pos, neg };
    })();

    return (
        <div className="pb-10 relative min-h-[500px]" style={{ display: "flex", flexDirection: "column", gap: 16 }}>
            {loading && <SalesOSLoader />}

            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 12 }}>
                <div>
                    <h1 style={{ fontSize: 22, fontWeight: 700, letterSpacing: "var(--ls-heading)", color: "var(--label-primary)" }}>Sent Emails</h1>
                    <p style={{ fontSize: 13, color: "var(--label-secondary)", marginTop: 2 }}>View and manage your sent email history.</p>
                </div>
                <DateRangePicker className="w-full md:w-[260px]" onUpdate={values => setDateRange(values.range)} />
            </div>

            <div className="filter-grid-3" style={{ gap: 12 }}>
                <MetricTile label="Emails Sent" value={loading ? "…" : metrics.total.toLocaleString()} color="var(--blue)" icon={<FaEnvelope style={{ width: 15, height: 15 }} />} />
                <MetricTile label="Positive Sentiment" value={loading ? "…" : metrics.pos.toLocaleString()} color="var(--green)" icon={<Reply style={{ width: 15, height: 15 }} />} />
                <MetricTile label="Negative Sentiment" value={loading ? "…" : metrics.neg.toLocaleString()} color="var(--orange)" icon={<Filter style={{ width: 15, height: 15 }} />} />
            </div>

            <div className="email-two-col" style={{ display: "grid", gap: 16, alignItems: "start" }}>
                <aside className="liquid-card email-filter-rail" style={{ padding: "14px 14px", display: "flex", flexDirection: "column", gap: 12, alignSelf: "start" }}>
                    <div style={{ position: "relative" }}>
                        <Search style={{ position: "absolute", left: 10, top: "50%", transform: "translateY(-50%)", width: 13, height: 13, color: "var(--label-tertiary)" }} />
                        <Input placeholder="Search recipients, subjects..." style={{ paddingLeft: 30, height: 36, width: "100%", background: "var(--fill-tertiary)", border: "1px solid var(--glass-border)", color: "var(--label-primary)", fontSize: 12, borderRadius: "var(--radius-md)" }} value={searchQuery} onChange={e => setSearchQuery(e.target.value)} />
                    </div>
                    <div>
                        <label style={{ display: "block", fontSize: 10, fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.06em", color: "var(--label-tertiary)", marginBottom: 5 }}>Board</label>
                        <EmailBoardFilter value={board} onChange={v => { setBoard(v); setPage(1); }} width="100%" />
                    </div>
                    <div>
                        <label style={{ display: "block", fontSize: 10, fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.06em", color: "var(--label-tertiary)", marginBottom: 5 }}>Sender</label>
                        <Select value={filters.sender} onValueChange={val => handleFilterChange("sender", val)}>
                            <SelectTrigger style={{ width: "100%", height: 36, fontSize: 12 }}><SelectValue placeholder="Sender" /></SelectTrigger>
                            <SelectContent>
                                <SelectItem value="all">All Senders</SelectItem>
                                {uniqueSenders.map(sender => <SelectItem key={sender} value={sender}>{sender}</SelectItem>)}
                            </SelectContent>
                        </Select>
                    </div>
                    <div>
                        <label style={{ display: "block", fontSize: 10, fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.06em", color: "var(--label-tertiary)", marginBottom: 5 }}>Email Step</label>
                        <Select value={filters.type} onValueChange={val => handleFilterChange("type", val)}>
                            <SelectTrigger style={{ width: "100%", height: 36, fontSize: 12 }}><SelectValue placeholder="Email Step" /></SelectTrigger>
                            <SelectContent>
                                <SelectItem value="all">All Steps</SelectItem>
                                {[1, 2, 3, 4, 5, 6, 7, 8].map(n => <SelectItem key={n} value={String(n)}>Email {n}</SelectItem>)}
                            </SelectContent>
                        </Select>
                    </div>
                    <button style={{ fontSize: 11, fontWeight: 600, color: "var(--label-secondary)", background: "var(--fill-tertiary)", border: "1px solid var(--glass-border)", padding: "7px 12px", borderRadius: "var(--radius-sm)", cursor: "pointer", height: 34 }}
                        onClick={() => { setSearchQuery(""); setDateRange(undefined); setFilters({ sender: "all", type: "all" }); setBoard("all"); setPage(1); }}>
                        Reset Filters
                    </button>
                </aside>

                <div style={{ display: "flex", flexDirection: "column", gap: 10, minWidth: 0 }}>
                    {!loading && paginatedEmails.length > 0 ? (
                        paginatedEmails.map(email => <SentEmailCard key={email.id} email={email} />)
                    ) : !loading ? (
                        <div style={{ display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", height: 200, color: "var(--label-tertiary)", border: "1px dashed var(--hairline)", borderRadius: "var(--radius-xl)" }}>
                            <FaEnvelope style={{ width: 28, height: 28, marginBottom: 8, opacity: 0.4 }} />
                            <p style={{ fontSize: 13 }}>No emails found matching your filters</p>
                        </div>
                    ) : null}

                    {!loading && filteredEmails.length > ITEMS_PER_PAGE && (
                        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", paddingTop: 12, borderTop: "1px solid var(--hairline)" }}>
                            <p style={{ fontSize: 12, color: "var(--label-tertiary)" }}>
                                Showing <span style={{ fontWeight: 700, color: "var(--label-primary)" }}>{(page - 1) * ITEMS_PER_PAGE + 1}</span>–<span style={{ fontWeight: 700, color: "var(--label-primary)" }}>{Math.min(page * ITEMS_PER_PAGE, filteredEmails.length)}</span> of <span style={{ fontWeight: 700, color: "var(--label-primary)" }}>{filteredEmails.length}</span>
                            </p>
                            <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                                <button style={{ display: "flex", alignItems: "center", gap: 4, padding: "5px 10px", borderRadius: "var(--radius-sm)", border: "1px solid var(--glass-border)", background: "var(--fill-tertiary)", color: "var(--label-secondary)", fontSize: 12, fontWeight: 500, cursor: "pointer", opacity: page === 1 ? 0.4 : 1 }} onClick={() => setPage(Math.max(1, page - 1))} disabled={page === 1}>
                                    <ArrowLeft style={{ width: 12, height: 12 }} /> Previous
                                </button>
                                <span style={{ fontSize: 12, fontWeight: 600, color: "var(--label-secondary)", padding: "0 8px" }}>Page {page} of {totalPages}</span>
                                <button style={{ display: "flex", alignItems: "center", gap: 4, padding: "5px 10px", borderRadius: "var(--radius-sm)", border: "1px solid var(--glass-border)", background: "var(--fill-tertiary)", color: "var(--label-secondary)", fontSize: 12, fontWeight: 500, cursor: "pointer", opacity: page === totalPages ? 0.4 : 1 }} onClick={() => setPage(Math.min(totalPages, page + 1))} disabled={page === totalPages}>
                                    Next <ArrowRight style={{ width: 12, height: 12 }} />
                                </button>
                            </div>
                        </div>
                    )}
                </div>
            </div>
        </div>
    );
}

function MetricTile({ label, value, color, icon }: { label: string; value: string; color: string; icon: ReactNode }) {
    return (
        <div className="liquid-card" style={{ padding: "12px 14px", display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
            <div style={{ minWidth: 0 }}>
                <p style={{ fontSize: 10, fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.06em", color: "var(--label-tertiary)" }}>{label}</p>
                <p style={{ fontSize: 22, fontWeight: 700, color: "var(--label-primary)", letterSpacing: "var(--ls-metric)", marginTop: 2 }}>{value}</p>
            </div>
            <div style={{ flexShrink: 0, padding: 9, borderRadius: "var(--radius-md)", background: `color-mix(in srgb, ${color} 12%, transparent)`, color }}>
                {icon}
            </div>
        </div>
    );
}

function SentEmailCard({ email }: { email: any }) {
    const [isOpen, setIsOpen] = useState(false);
    const [htmlModalOpen, setHtmlModalOpen] = useState(false);
    const isHtmlDoc = isFullHtmlDocument(email.content);
    // Plain-text preview for the collapsed row: drop <head>/<title>/<style>/comments and the
    // duplicated brand lines of our template, so it starts with the actual message.
    const stripHtml = (html: string) => {
        if (!html) return "";
        const text = dedupeBrandHtml(html)
            .replace(/<head[\s\S]*?<\/head>/gi, " ")
            .replace(/<title[\s\S]*?<\/title>/gi, " ")
            .replace(/<style[\s\S]*?<\/style>/gi, " ")
            .replace(/<script[\s\S]*?<\/script>/gi, " ")
            .replace(/<!--[\s\S]*?-->/g, " ")
            .replace(/<(br|p|div|li|h[1-6]|tr|td)[^>]*>/gi, " ")
            .replace(/<\/?[^>]+(>|$)/g, "")
            .replace(/&nbsp;/gi, " ")
            .replace(/&#39;|&apos;/gi, "'")
            .replace(/&quot;/gi, '"')
            .replace(/&amp;/gi, "&")
            .replace(/\s+/g, " ")
            .trim();
        return text.replace(/^(ScalePods Sales OS\s+)+/i, "");
    };

    return (
        <Collapsible open={isOpen} onOpenChange={setIsOpen} className="liquid-card" style={{ padding: 0, overflow: "hidden", transition: "all 150ms" }}>
            <CollapsibleTrigger asChild>
                <div style={{ padding: "14px 18px", cursor: "pointer" }}>
                    <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 12, justifyContent: "space-between" }}>
                        <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
                            <div style={{ width: 38, height: 38, flexShrink: 0, background: "rgba(48,209,88,0.12)", borderRadius: "50%", display: "flex", alignItems: "center", justifyContent: "center", border: "1px solid rgba(48,209,88,0.2)" }}>
                                <FaEnvelope style={{ width: 16, height: 16, color: "var(--green)" }} />
                            </div>
                            <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                                <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                                    <span style={{ display: "inline-flex", alignItems: "center", padding: "2px 7px", borderRadius: "var(--radius-xs)", fontSize: 10, fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.05em", background: "var(--fill-tertiary)", color: "var(--label-secondary)" }}>{email.type}</span>
                                    {email.boardLabel && email.board !== "leads" && (
                                        <span style={{ display: "inline-flex", alignItems: "center", padding: "2px 8px", borderRadius: "var(--radius-xs)", fontSize: 10, fontWeight: 700, background: "rgba(10,132,255,0.12)", color: "var(--blue)", border: "1px solid rgba(10,132,255,0.25)" }}>{email.boardLabel}</span>
                                    )}
                                    {email.board === "leads" && (
                                        <span style={{ display: "inline-flex", alignItems: "center", padding: "2px 8px", borderRadius: "var(--radius-xs)", fontSize: 10, fontWeight: 700, background: "rgba(48,209,88,0.12)", color: "var(--green)", border: "1px solid rgba(48,209,88,0.25)" }}>Leads</span>
                                    )}
                                    {email.propertyType && (
                                        <span style={{ display: "inline-flex", alignItems: "center", padding: "2px 8px", borderRadius: "var(--radius-xs)", fontSize: 10, fontWeight: 700, textTransform: "capitalize", background: "rgba(175,82,222,0.12)", color: "var(--purple)", border: "1px solid rgba(175,82,222,0.25)" }}>{email.propertyType}</span>
                                    )}
                                    {email.propertyCategory && (
                                        <span style={{ display: "inline-flex", alignItems: "center", padding: "2px 8px", borderRadius: "var(--radius-xs)", fontSize: 10, fontWeight: 700, textTransform: "capitalize", background: "rgba(255,159,10,0.12)", color: "var(--orange)", border: "1px solid rgba(255,159,10,0.25)" }}>{email.propertyCategory}</span>
                                    )}
                                    {email.sentiment && (
                                        <span style={{ display: "inline-flex", alignItems: "center", padding: "2px 8px", borderRadius: "var(--radius-xs)", fontSize: 10, fontWeight: 700, textTransform: "capitalize", background: String(email.sentiment).toLowerCase().includes("positive") ? "rgba(48,209,88,0.12)" : String(email.sentiment).toLowerCase().includes("negative") ? "rgba(255,69,58,0.10)" : "rgba(142,142,147,0.14)", color: String(email.sentiment).toLowerCase().includes("positive") ? "var(--green)" : String(email.sentiment).toLowerCase().includes("negative") ? "var(--red)" : "var(--label-secondary)" }}>{email.sentiment}</span>
                                    )}
                                    {email.hasReplied && (
                                        <span style={{ display: "inline-flex", alignItems: "center", gap: 3, padding: "2px 7px", borderRadius: "var(--radius-xs)", fontSize: 10, fontWeight: 700, background: "rgba(48,209,88,0.12)", color: "var(--green)" }}>
                                            <Reply style={{ width: 10, height: 10 }} /> Replied
                                        </span>
                                    )}
                                    {email.sentDate && <span style={{ display: "inline-flex", alignItems: "center", padding: "2px 7px", borderRadius: "var(--radius-xs)", fontSize: 10, background: "rgba(10,132,255,0.08)", color: "var(--blue)" }}>{email.sentDate}</span>}
                                    {email.status && <span style={{ display: "inline-flex", alignItems: "center", padding: "2px 7px", borderRadius: "var(--radius-xs)", fontSize: 10, fontWeight: 700, background: String(email.status).toUpperCase().includes("SENT") ? "rgba(48,209,88,0.12)" : "rgba(255,69,58,0.10)", color: String(email.status).toUpperCase().includes("SENT") ? "var(--green)" : "var(--red)" }}>{email.status}</span>}
                                </div>
                                <h4 style={{ fontSize: 14, fontWeight: 700, color: "var(--label-primary)" }}>
                                    {email.leadName || email.recipient}
                                    {email.subject && email.subject !== email.type && (
                                        <span style={{ fontWeight: 500, color: "var(--label-tertiary)" }}> · {email.subject}</span>
                                    )}
                                </h4>
                                {!isOpen && (
                                    <p style={{ fontSize: 12, color: "var(--label-tertiary)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", maxWidth: 400 }}>
                                        {stripHtml(email.content).substring(0, 80)}...
                                    </p>
                                )}
                            </div>
                        </div>
                        <div style={{ flexShrink: 0, color: "var(--label-tertiary)" }}>
                            {isOpen ? <ChevronUp style={{ width: 14, height: 14 }} /> : <ChevronDown style={{ width: 14, height: 14 }} />}
                        </div>
                    </div>
                </div>
            </CollapsibleTrigger>
            <CollapsibleContent>
                <div style={{ padding: "0 18px 18px", borderTop: "1px solid var(--hairline)", paddingTop: 14 }}>
                    <div style={{ paddingLeft: 50, display: "flex", flexDirection: "column", gap: 10 }}>
                        {email.sender && <p style={{ fontSize: 11, color: "var(--label-tertiary)" }}><span style={{ fontWeight: 600, color: "var(--label-secondary)" }}>From:</span> {email.sender}</p>}
                        {email.recipient && email.recipient !== email.sender && <p style={{ fontSize: 11, color: "var(--label-tertiary)" }}><span style={{ fontWeight: 600, color: "var(--label-secondary)" }}>To:</span> {email.recipient}</p>}
                        {email.provider && <p style={{ fontSize: 11, color: "var(--label-tertiary)" }}><span style={{ fontWeight: 600, color: "var(--label-secondary)" }}>Provider:</span> {email.provider}</p>}
                        {email.note && (
                            <div style={{ fontSize: 12, color: "var(--label-secondary)", background: "var(--fill-tertiary)", border: "1px solid var(--glass-border)", borderRadius: "var(--radius-sm)", padding: "8px 10px", lineHeight: 1.5 }}>
                                <span style={{ fontWeight: 700, color: "var(--label-primary)" }}>AI Note: </span>{email.note}
                            </div>
                        )}
                        {isHtmlDoc ? (
                            <>
                                <EmailHtmlPreview html={email.content} onOpen={() => setHtmlModalOpen(true)} />
                                <EmailHtmlModal html={email.content} open={htmlModalOpen} onOpenChange={setHtmlModalOpen} />
                            </>
                        ) : (
                            <div style={{ fontSize: 13, color: "var(--label-primary)", lineHeight: 1.6 }}>
                                <div className="email-content" dangerouslySetInnerHTML={{ __html: email.content }} />
                            </div>
                        )}
                    </div>
                </div>
            </CollapsibleContent>
        </Collapsible>
    );
}

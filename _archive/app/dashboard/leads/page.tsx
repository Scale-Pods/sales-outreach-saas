"use client";

import { getDefaultRange } from "@/lib/date-defaults";
import { useEffect, useState, useMemo, useRef } from "react";
import {
    Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import { PieChart, Pie, Cell, ResponsiveContainer } from "recharts";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Progress } from "@/components/ui/progress";
import { Badge } from "@/components/ui/badge";
import {
    Users, AlertCircle, Loader2, RefreshCw, ChevronLeft, ChevronRight, Search} from "lucide-react";
import { FaEnvelope, FaPhoneAlt, FaWhatsapp } from "react-icons/fa";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { DateRangePicker } from "@/components/ui/date-range-picker";
import { subDays } from "date-fns";
import { SalesOSLoader } from "@/components/sales-os-loader";
import { consolidateLeads } from "@/lib/leads-utils";
import type { OutreachLead } from "@/lib/outreach-types";

// ── Progress model: a lead's outreach journey across channels ────────────────
// Real 30-day cadence: WhatsApp day 1/5/11/17/23/29, Email day 2/7/13/19/25,
// Call day 3/9/15/21/27/30 — 17 steps total. Position within a channel (1st
// WhatsApp send, 2nd WhatsApp send, ...) maps to wa_N/email_N/call_N in order.
//
// A step counts only once it has actually been processed. A bare "YYYY-MM-DD"
// in wa_N_sent_at / email_N_sent_at / call_N_date is just the SCHEDULED day.
//   WhatsApp: wa_N_sent_at carries a time or a "- Done" suffix
//     ("2026-11-07 10:07 - Done", "03/11/2026, 10:21:54").
//   Email: email_N_sent_at ends in "- Done" / "- Failed" or carries a time
//     ("2026-11-04 11:01 - Done", "2026-11-04 - Failed") — the slot was processed.
//   Call: call_N_date is a full timestamp ("2026-11-05T10:04:11.455+03:00"),
//     written when the call connected/ended; or the call has a sentiment, note or
//     recording (inbound calls arrive with no date).
const HAS_TIME_RE = /\d{1,2}:\d{2}/;
const PROCESSED_SUFFIX_RE = /-\s*(done|failed)\s*$/i;

function rawOf(l: OutreachLead): Record<string, any> { return (l as any).raw || l; }
function waDone(l: OutreachLead, n: number): boolean {
    const at = String(rawOf(l)[`wa_${n}_sent_at`] ?? "").trim();
    return PROCESSED_SUFFIX_RE.test(at) || HAS_TIME_RE.test(at);
}
function emailDone(l: OutreachLead, n: number): boolean {
    const at = String(rawOf(l)[`email_${n}_sent_at`] ?? "").trim();
    return PROCESSED_SUFFIX_RE.test(at) || HAS_TIME_RE.test(at);
}
function callDone(l: OutreachLead, n: number): boolean {
    const r = rawOf(l);
    if (HAS_TIME_RE.test(String(r[`call_${n}_date`] ?? ""))) return true;
    return !!(r[`call_${n}_sentiment`] || r[`call_${n}_note`] || r[`call_recording_${n}`]);
}

const JOURNEY_STEPS: { key: string; label: string; day: number; test: (l: OutreachLead) => boolean }[] = [
    { key: "wa1", label: "WhatsApp (Day 1)", day: 1, test: l => waDone(l, 1) },
    { key: "em1", label: "Email (Day 2)", day: 2, test: l => emailDone(l, 1) },
    { key: "c1", label: "Voice Call (Day 3)", day: 3, test: l => callDone(l, 1) },
    { key: "wa2", label: "WhatsApp (Day 5)", day: 5, test: l => waDone(l, 2) },
    { key: "em2", label: "Email (Day 7)", day: 7, test: l => emailDone(l, 2) },
    { key: "c2", label: "Voice Call (Day 9)", day: 9, test: l => callDone(l, 2) },
    { key: "wa3", label: "WhatsApp (Day 11)", day: 11, test: l => waDone(l, 3) },
    { key: "em3", label: "Email (Day 13)", day: 13, test: l => emailDone(l, 3) },
    { key: "c3", label: "Voice Call (Day 15)", day: 15, test: l => callDone(l, 3) },
    { key: "wa4", label: "WhatsApp (Day 17)", day: 17, test: l => waDone(l, 4) },
    { key: "em4", label: "Email (Day 19)", day: 19, test: l => emailDone(l, 4) },
    { key: "c4", label: "Voice Call (Day 21)", day: 21, test: l => callDone(l, 4) },
    { key: "wa5", label: "WhatsApp (Day 23)", day: 23, test: l => waDone(l, 5) },
    { key: "em5", label: "Email (Day 25)", day: 25, test: l => emailDone(l, 5) },
    { key: "c5", label: "Voice Call (Day 27)", day: 27, test: l => callDone(l, 5) },
    { key: "wa6", label: "WhatsApp (Day 29)", day: 29, test: l => waDone(l, 6) },
    { key: "c6", label: "Voice Call (Day 30)", day: 30, test: l => callDone(l, 6) },
];

function ProgressBreakdown({ lead }: { lead: OutreachLead }) {
    const breakdown = JOURNEY_STEPS.map(s => ({ name: s.label, isCompleted: s.test(lead) }));
    const completedCount = breakdown.filter(b => b.isCompleted).length;
    const progress = Math.round((completedCount / JOURNEY_STEPS.length) * 100);

    const data = [
        { name: "Completed", value: completedCount, color: "#10b981" },
        { name: "Remaining", value: JOURNEY_STEPS.length - completedCount, color: "var(--fill-secondary)" },
    ];

    return (
        <Dialog>
            <DialogTrigger asChild>
                <div className="cursor-pointer group relative">
                    <div className="flex justify-between items-center text-xs text-[var(--label-secondary)] mb-1.5">
                        <div className="flex items-center gap-1 group-hover:text-[var(--blue)] transition-colors">
                            <span className="font-medium">Step {completedCount} of {JOURNEY_STEPS.length}</span>
                            <ChevronRight className="h-3 w-3 opacity-0 -ml-1 group-hover:opacity-100 group-hover:ml-0 transition-all duration-300" />
                        </div>
                        <span className="font-bold text-[var(--label-primary)]">{progress}%</span>
                    </div>
                    <Progress value={progress} className="h-2 bg-[var(--fill-secondary)]" indicatorClassName="bg-gradient-to-r from-blue-500 to-cyan-500" />
                </div>
            </DialogTrigger>
            <DialogContent className="apple-dialog max-w-md">
                <DialogHeader>
                    <DialogTitle className="flex items-center gap-2" style={{ color: "var(--label-primary)" }}>
                        <span>Lead Journey</span>
                        {lead.workflow_name && (
                            <Badge variant="outline" className="ml-2 bg-[var(--fill-secondary)] text-[var(--label-primary)] border-[var(--glass-border)]">
                                {lead.workflow_name}
                            </Badge>
                        )}
                    </DialogTitle>
                </DialogHeader>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-6 py-4">
                    <div className="h-[160px] relative flex items-center justify-center">
                        <ResponsiveContainer width="100%" height="100%">
                            <PieChart>
                                <Pie data={data} cx="50%" cy="50%" innerRadius={40} outerRadius={60} paddingAngle={5} dataKey="value" stroke="none">
                                    {data.map((entry, index) => <Cell key={`cell-${index}`} fill={entry.color} />)}
                                </Pie>
                            </PieChart>
                        </ResponsiveContainer>
                        <div className="absolute inset-0 flex items-center justify-center flex-col">
                            <span className="text-2xl font-bold text-[var(--label-primary)]">{progress}%</span>
                            <span className="text-[10px] text-[var(--label-tertiary)] uppercase font-bold">Complete</span>
                        </div>
                    </div>
                    <div className="space-y-2 max-h-[200px] overflow-y-auto custom-scrollbar pr-1">
                        {breakdown.map((step, i) => (
                            <div key={i} className="flex items-center gap-2 text-sm">
                                <div className={`h-2 w-2 rounded-full ${step.isCompleted ? "bg-emerald-500" : "bg-[var(--fill-secondary)]"}`} />
                                <span className={step.isCompleted ? "text-[var(--label-primary)] font-medium" : "text-[var(--label-tertiary)]"}>
                                    {step.name}
                                </span>
                            </div>
                        ))}
                    </div>
                </div>
            </DialogContent>
        </Dialog>
    );
}

export default function LeadsPage() {
    const [dateRange, setDateRange] = useState<any>(getDefaultRange());
    const [leads, setLeads] = useState<OutreachLead[]>([]);
    const [loadingLeads, setLoadingLeads] = useState(true);
    const [templates, setTemplates] = useState<any[]>([]);
    const [view, setView] = useState<"leads" | "templates">("leads");
    const [templateFilter, setTemplateFilter] = useState<"email" | "whatsapp">("email");
    const [error, setError] = useState<string | null>(null);
    const [currentPage, setCurrentPage] = useState(1);
    const itemsPerPage = 10;

    const [searchQuery, setSearchQuery] = useState("");
    const [statusFilter, setStatusFilter] = useState("all");
    const [channelFilter, setChannelFilter] = useState("all");
    const [stageFilter, setStageFilter] = useState("all");

    useEffect(() => {
        setCurrentPage(1);
    }, [view, templateFilter, searchQuery, statusFilter, channelFilter, stageFilter, dateRange]);

    // Changing page: bring the card header back into view instead of leaving the
    // scroll position wherever the longer/shorter page left it.
    const cardTopRef = useRef<HTMLDivElement>(null);
    const goToPage = (p: number) => {
        setCurrentPage(p);
        requestAnimationFrame(() => {
            cardTopRef.current?.scrollIntoView({ block: "start", behavior: "auto" });
        });
    };

    const loading = view === "leads" ? loadingLeads : false;

    const fetchTemplates = async () => {
        setError(null);
        try {
            const response = await fetch("/api/templates");
            if (!response.ok) throw new Error("Failed to fetch templates");
            setTemplates(await response.json());
        } catch (err) {
            console.error(err);
            setError("Could not load templates. Please try again later.");
        }
    };

    useEffect(() => {
        if (view === "templates") fetchTemplates();
    }, [view]);

    const stageOptions = useMemo(() => {
        const set = new Set<string>();
        leads.forEach((l: any) => { if (l.lead_stage) set.add(l.lead_stage); });
        return Array.from(set).sort();
    }, [leads]);

    // Leads come straight across your workspace, filtered server-side on created_at
    // for the selected range. "Total Leads" is the row count of that same query,
    // so the badge and the table can never disagree.
    const fetchLeadsInRange = async () => {
        if (!dateRange?.from) return;
        setLoadingLeads(true);
        try {
            const start = new Date(dateRange.from); start.setHours(0, 0, 0, 0);
            const end = new Date(dateRange.to || dateRange.from); end.setHours(23, 59, 59, 999);
            const qs = new URLSearchParams({ from: start.toISOString(), to: end.toISOString() });
            const res = await fetch(`/api/leads?${qs.toString()}`, { cache: "no-store" });
            if (!res.ok) throw new Error("Failed to fetch leads");
            setLeads(consolidateLeads(await res.json()));
        } catch (err) {
            console.error(err);
            setError("Could not load leads. Please try again later.");
        } finally {
            setLoadingLeads(false);
        }
    };

    useEffect(() => {
        fetchLeadsInRange();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [dateRange]);

    const dateScopedLeads = leads;

    const filteredLeads = useMemo(() => {
        return dateScopedLeads.filter(lead => {
            if (searchQuery) {
                const s = searchQuery.toLowerCase();
                const match = lead.name?.toLowerCase().includes(s)
                    || lead.email?.toLowerCase().includes(s)
                    || lead.phone?.toLowerCase().includes(s)
                    || (lead.company_name || "").toLowerCase().includes(s)
                    || (lead.crm_id || "").toLowerCase().includes(s)
                    || (lead.crm_name || "").toLowerCase().includes(s)
                    || (lead.module_name || "").toLowerCase().includes(s)
                    || (lead.property_type || "").toLowerCase().includes(s)
                    || (lead.property_category || "").toLowerCase().includes(s);
                if (!match) return false;
            }

            if (statusFilter !== "all") {
                const isReplied = lead.replied === "Yes";
                if (statusFilter === "replied" && !isReplied) return false;
                if (statusFilter === "sent" && isReplied) return false;
            }

            if (channelFilter !== "all") {
                const hasEmail = lead.email && lead.email !== "No Email";
                const hasWa = !!lead.phone;
                const hasCall = lead.call_slots.length > 0;
                if (channelFilter === "email" && !hasEmail) return false;
                if (channelFilter === "whatsapp" && !hasWa) return false;
                if (channelFilter === "voice" && !hasCall) return false;
            }

            if (stageFilter !== "all" && lead.lead_stage !== stageFilter) return false;

            return true;
        });
    }, [dateScopedLeads, searchQuery, statusFilter, channelFilter, stageFilter]);

    if (error) {
        return (
            <div className="p-6">
                <Alert variant="destructive">
                    <AlertCircle className="h-4 w-4" />
                    <AlertTitle>Error</AlertTitle>
                    <AlertDescription>{error}</AlertDescription>
                </Alert>
            </div>
        );
    }

    return (
        <div className="space-y-6 relative min-h-[500px]">
            {loading && leads.length === 0 && <SalesOSLoader />}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                    <h1 style={{ fontSize: 22, fontWeight: 700, letterSpacing: "var(--ls-heading)", color: "var(--label-primary)" }}>Leads</h1>
                    <p style={{ fontSize: 13, color: "var(--label-secondary)", marginTop: 2 }}>Manage and track your outreach leads.</p>
                </div>
                <div className="flex items-center gap-2 flex-wrap">
                    {view === "leads" && <DateRangePicker onUpdate={({ range }) => setDateRange(range)} />}
                    <Button variant="outline" size="sm" onClick={() => view === "leads" ? fetchLeadsInRange() : fetchTemplates()} className="border-[var(--glass-border)] bg-[var(--fill-tertiary)] hover:bg-[var(--fill-secondary)] text-[var(--label-primary)] h-9">
                        <RefreshCw className={`h-4 w-4 mr-2 ${loading ? "animate-spin" : ""}`} />
                        Refresh
                    </Button>
                    <div style={{ background: "var(--fill-secondary)", border: "1px solid var(--glass-border)", padding: "6px 12px", borderRadius: "var(--radius-md)", fontSize: 13, fontWeight: 500, color: "var(--label-secondary)" }}>
                        {view === "leads"
                            ? `Total Leads: ${loadingLeads && leads.length === 0 ? "…" : dateScopedLeads.length.toLocaleString()}`
                            : `Templates: ${templates.length}`}
                    </div>
                </div>
            </div>

            <div ref={cardTopRef} className="liquid-card" style={{ padding: 0, overflow: "hidden", scrollMarginTop: 72 }}>
                <div style={{ padding: "16px 20px", borderBottom: "1px solid var(--separator)" }}>
                    <div className="flex items-center gap-2">
                        {view === "leads" ? <Users className="h-5 w-5 text-[var(--blue)]" /> : <AlertCircle className="h-5 w-5 text-[var(--purple)]" />}
                        <h2 style={{ fontSize: 16, fontWeight: 600, color: "var(--label-primary)" }}>{view === "leads" ? "All Leads" : "Templates Library"}</h2>
                    </div>
                    <p style={{ fontSize: 12, color: "var(--label-secondary)", marginTop: 2 }}>
                        {view === "leads" ? "Real-time data across your workspace." : "Manage your messaging templates."}
                    </p>
                </div>

                {view === "leads" && (
                    <div style={{ padding: "12px 14px", background: "var(--fill-quaternary)", borderBottom: "1px solid var(--separator)", display: "flex", flexWrap: "wrap", alignItems: "center", gap: 12 }}>
                        <div style={{ position: "relative", flex: 1, minWidth: 240 }}>
                            <Search size={16} style={{ position: "absolute", left: 12, top: "50%", transform: "translateY(-50%)", color: "var(--label-tertiary)", pointerEvents: "none" }} />
                            <Input placeholder="Search by name, CRM, module, email, phone, or property..." className="border-none" style={{ paddingLeft: 36, height: 40, background: "var(--fill-tertiary)", border: "1px solid var(--glass-border)", color: "var(--label-primary)", borderRadius: "var(--radius-md)", fontSize: 13 }} value={searchQuery} onChange={(e) => setSearchQuery(e.target.value)} />
                        </div>
                        <div className="flex items-center gap-3">
                            <Select value={statusFilter} onValueChange={setStatusFilter}>
                                <SelectTrigger className="border-none" style={{ width: 150, height: 40, background: "var(--fill-tertiary)", border: "1px solid var(--glass-border)", color: "var(--label-primary)", borderRadius: "var(--radius-md)" }}><SelectValue placeholder="Reply Status" /></SelectTrigger>
                                <SelectContent className="apple-dialog">
                                    <SelectItem value="all">All Status</SelectItem>
                                    <SelectItem value="replied">Replied</SelectItem>
                                    <SelectItem value="sent">Sent Only</SelectItem>
                                </SelectContent>
                            </Select>
                            <Select value={channelFilter} onValueChange={setChannelFilter}>
                                <SelectTrigger className="border-none" style={{ width: 150, height: 40, background: "var(--fill-tertiary)", border: "1px solid var(--glass-border)", color: "var(--label-primary)", borderRadius: "var(--radius-md)" }}><SelectValue placeholder="Channel" /></SelectTrigger>
                                <SelectContent className="apple-dialog">
                                    <SelectItem value="all">All Channels</SelectItem>
                                    <SelectItem value="email">Email</SelectItem>
                                    <SelectItem value="whatsapp">WhatsApp</SelectItem>
                                    <SelectItem value="voice">Voice</SelectItem>
                                </SelectContent>
                            </Select>
                            <Select value={stageFilter} onValueChange={setStageFilter}>
                                <SelectTrigger className="border-none" style={{ width: 160, height: 40, background: "var(--fill-tertiary)", border: "1px solid var(--glass-border)", color: "var(--label-primary)", borderRadius: "var(--radius-md)" }}><SelectValue placeholder="Stage" /></SelectTrigger>
                                <SelectContent className="apple-dialog">
                                    <SelectItem value="all">All Stages</SelectItem>
                                    {stageOptions.map(st => <SelectItem key={st} value={st}>{st}</SelectItem>)}
                                </SelectContent>
                            </Select>
                            {(searchQuery || statusFilter !== "all" || channelFilter !== "all" || stageFilter !== "all") && (
                                <Button variant="ghost" size="sm" className="text-[var(--label-secondary)] hover:text-rose-600 h-10 px-3 hover:bg-[var(--fill-secondary)] rounded-md" onClick={() => { setSearchQuery(""); setStatusFilter("all"); setChannelFilter("all"); setStageFilter("all"); }}>Clear</Button>
                            )}
                        </div>
                    </div>
                )}

                <div className="p-0">
                    {view === "leads" ? (
                        <>
                            <div className="overflow-x-auto">
                                <Table style={{ minWidth: 1080 }}>
                                    <TableHeader style={{ borderBottom: "1px solid var(--separator)" }}>
                                        <TableRow className="bg-[var(--fill-quaternary)] border-none hover:bg-[var(--fill-quaternary)]">
                                            <TableHead className="w-[210px] h-9 py-2 text-[11px] uppercase tracking-wide" style={{ color: "var(--label-tertiary)" }}>Name</TableHead>
                                            <TableHead className="h-9 py-2 text-[11px] uppercase tracking-wide" style={{ color: "var(--label-tertiary)" }}>Module</TableHead>
                                            <TableHead className="h-9 py-2 text-[11px] uppercase tracking-wide" style={{ color: "var(--label-tertiary)" }}>Email</TableHead>
                                            <TableHead className="h-9 py-2 text-[11px] uppercase tracking-wide" style={{ color: "var(--label-tertiary)" }}>Phone</TableHead>
                                            <TableHead className="h-9 py-2 text-[11px] uppercase tracking-wide" style={{ color: "var(--label-tertiary)" }}>Property</TableHead>
                                            <TableHead className="h-9 py-2 text-[11px] uppercase tracking-wide" style={{ color: "var(--label-tertiary)" }}>Channels</TableHead>
                                            <TableHead className="h-9 py-2 text-[11px] uppercase tracking-wide" style={{ color: "var(--label-tertiary)" }}>Stage</TableHead>
                                            <TableHead className="h-9 py-2 text-[11px] uppercase tracking-wide" style={{ color: "var(--label-tertiary)" }}>Reply</TableHead>
                                            <TableHead className="w-[200px] h-9 py-2 text-[11px] uppercase tracking-wide" style={{ color: "var(--label-tertiary)" }}>Progress</TableHead>
                                        </TableRow>
                                    </TableHeader>
                                    <TableBody>
                                        {loading && leads.length === 0 ? (
                                            <TableRow className="border-none hover:bg-transparent">
                                                <TableCell colSpan={9} className="h-24 text-center">
                                                    <div className="flex items-center justify-center gap-2 text-[var(--label-secondary)]">
                                                        <Loader2 className="h-4 w-4 animate-spin" /> Loading leads...
                                                    </div>
                                                </TableCell>
                                            </TableRow>
                                        ) : filteredLeads.length === 0 ? (
                                            <TableRow className="border-none hover:bg-transparent">
                                                <TableCell colSpan={9} className="h-24 text-center text-[var(--label-secondary)]">No leads matching these filters.</TableCell>
                                            </TableRow>
                                        ) : (
                                            filteredLeads.slice((currentPage - 1) * itemsPerPage, currentPage * itemsPerPage).map((lead, index) => {
                                                const displayName = lead.full_name || [lead.first_name, lead.last_name].filter(Boolean).join(" ") || lead.name;
                                                const pill = { display: "inline-flex", alignItems: "center", padding: "1px 7px", borderRadius: "var(--radius-sm)", fontSize: 10, fontWeight: 700, textTransform: "capitalize" as const, lineHeight: "16px" };
                                                return (
                                                <TableRow key={lead.lead_id || index} className="hover:bg-[var(--fill-quaternary)] border-b border-[var(--separator)] transition-colors">
                                                    <TableCell className="font-medium text-[var(--label-primary)] py-2 align-middle">
                                                        <div className="text-[13px] leading-tight">{displayName}</div>
                                                        {(lead.company_name || lead.crm_name || lead.crm_id) && (
                                                            <div className="text-[10.5px] text-[var(--label-tertiary)] font-normal leading-tight truncate max-w-[210px]">
                                                                {[lead.company_name, lead.crm_name].filter(Boolean).join(" · ")}
                                                                {(lead.company_name || lead.crm_name) && lead.crm_id ? " · " : ""}
                                                                {lead.crm_id && <span className="font-mono">{lead.crm_id}</span>}
                                                            </div>
                                                        )}
                                                    </TableCell>
                                                    <TableCell className="py-2 align-middle">
                                                        {lead.module_name
                                                            ? <span style={{ ...pill, background: "color-mix(in srgb, var(--indigo) 12%, transparent)", color: "var(--indigo)" }}>{lead.module_name}</span>
                                                            : <span className="text-[var(--label-tertiary)]">—</span>}
                                                    </TableCell>
                                                    <TableCell className={`text-[12px] py-2 align-middle max-w-[220px] truncate ${lead.email === "No Email" ? "text-[var(--label-tertiary)] italic" : "text-[var(--label-secondary)]"}`}>
                                                        {lead.email}
                                                    </TableCell>
                                                    <TableCell className="text-[var(--label-secondary)] text-[12px] py-2 align-middle whitespace-nowrap">{lead.phone || "—"}</TableCell>
                                                    <TableCell className="py-2 align-middle">
                                                        <div className="flex flex-wrap gap-1">
                                                            {lead.property_type && <span style={{ ...pill, background: "color-mix(in srgb, var(--purple) 12%, transparent)", color: "var(--purple)" }}>{lead.property_type}</span>}
                                                            {lead.property_category && <span style={{ ...pill, background: "color-mix(in srgb, var(--orange) 12%, transparent)", color: "var(--orange)" }}>{lead.property_category}</span>}
                                                            {!lead.property_type && !lead.property_category && <span className="text-[var(--label-tertiary)]">—</span>}
                                                        </div>
                                                    </TableCell>
                                                    <TableCell className="py-2 align-middle">
                                                        <div className="flex items-center gap-1.5">
                                                            {lead.email && lead.email !== "No Email" && <FaEnvelope className="h-3.5 w-3.5 text-[var(--blue)]" aria-label="Email" />}
                                                            {lead.phone && <FaWhatsapp className="h-3.5 w-3.5 text-[var(--green)]" aria-label="WhatsApp" />}
                                                            {lead.call_slots.length > 0 && <FaPhoneAlt className="h-3.5 w-3.5 text-[var(--purple)]" aria-label="Voice" />}
                                                            {!(lead.email && lead.email !== "No Email") && !lead.phone && lead.call_slots.length === 0 && <span className="text-[var(--label-tertiary)]">—</span>}
                                                        </div>
                                                    </TableCell>
                                                    <TableCell className="py-2 align-middle">
                                                        <span style={{ ...pill, textTransform: "uppercase", letterSpacing: "0.04em", background: "color-mix(in srgb, var(--blue) 12%, transparent)", color: "var(--blue)", maxWidth: 150, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", display: "inline-block" }}>
                                                            {lead.lead_stage || lead.lead_status || "—"}
                                                        </span>
                                                    </TableCell>
                                                    <TableCell className="py-2 align-middle">
                                                        <span style={{ ...pill, background: lead.replied === "Yes" ? "color-mix(in srgb, var(--green) 12%, transparent)" : "var(--fill-secondary)", color: lead.replied === "Yes" ? "var(--green)" : "var(--label-secondary)" }}>
                                                            {lead.replied === "Yes" ? "Replied" : "Sent"}
                                                        </span>
                                                    </TableCell>
                                                    <TableCell className="py-2 align-middle"><ProgressBreakdown lead={lead} /></TableCell>
                                                </TableRow>
                                                );
                                            })
                                        )}
                                    </TableBody>
                                </Table>
                            </div>
                            <PaginationFooter totalItems={filteredLeads.length} currentPage={currentPage} itemsPerPage={itemsPerPage} onPageChange={goToPage} />
                        </>
                    ) : (
                        <div className="p-3 sm:p-5 space-y-4">
                            <div className="flex justify-center">
                                <div className="bg-[var(--fill-tertiary)] p-1 rounded-lg inline-flex items-center gap-1">
                                    <Button variant="ghost" size="sm" onClick={() => setTemplateFilter("email")} className={`text-xs h-8 px-4 rounded-md transition-all ${templateFilter === "email" ? "bg-[var(--bg-layer1)] text-[var(--label-primary)] shadow-sm font-semibold" : "text-[var(--label-secondary)] hover:text-[var(--label-primary)]"}`}>Email Templates</Button>
                                    <Button variant="ghost" size="sm" onClick={() => setTemplateFilter("whatsapp")} className={`text-xs h-8 px-4 rounded-md transition-all ${templateFilter === "whatsapp" ? "bg-[var(--bg-layer1)] text-[var(--label-primary)] shadow-sm font-semibold" : "text-[var(--label-secondary)] hover:text-[var(--label-primary)]"}`}>WhatsApp Templates</Button>
                                </div>
                            </div>
                            {templates.filter(t => t.type === templateFilter).length === 0 ? (
                                <div className="text-center text-[var(--label-secondary)] py-10">No {templateFilter} templates found.</div>
                            ) : (
                                <>
                                    <div className="grid grid-cols-1 gap-3 sm:gap-4 max-w-3xl mx-auto w-full">
                                        {templates.filter(t => t.type === templateFilter).slice((currentPage - 1) * itemsPerPage, currentPage * itemsPerPage).map((template: any, idx) => (
                                            <div key={template.id || idx} className="liquid-card border-none overflow-hidden" style={{ padding: 0 }}>
                                                <div style={{ background: "var(--fill-quaternary)", borderBottom: "1px solid var(--separator)", padding: "10px 14px", display: "flex", flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
                                                    <div className="flex items-center gap-2.5 min-w-0">
                                                        <div className={`p-1.5 rounded-md shrink-0 ${template.type === "email" ? "bg-[var(--blue)]/10 text-[var(--blue)]" : "bg-[var(--green)]/10 text-[var(--green)]"}`}>
                                                            {template.type === "email" ? <FaEnvelope className="h-4 w-4" /> : <FaWhatsapp className="h-4 w-4" />}
                                                        </div>
                                                        <div className="font-semibold text-[13px] text-[var(--label-primary)] truncate">{template.name || `Template ${idx + 1}`}</div>
                                                    </div>
                                                    {template.category && (
                                                        <Badge variant="secondary" className="text-xs bg-[var(--fill-secondary)] border border-[var(--glass-border)] text-[var(--label-secondary)] shadow-none">{template.category}</Badge>
                                                    )}
                                                </div>
                                                <div className="px-4 py-3 bg-transparent">
                                                    <div className="whitespace-pre-wrap break-words text-[12.5px] text-[var(--label-secondary)] font-sans leading-relaxed max-h-60 overflow-y-auto custom-scrollbar">
                                                        {typeof template.body === "string" ? template.body : JSON.stringify(template, null, 2)}
                                                    </div>
                                                </div>
                                            </div>
                                        ))}
                                    </div>
                                    <PaginationFooter totalItems={templates.filter(t => t.type === templateFilter).length} currentPage={currentPage} itemsPerPage={itemsPerPage} onPageChange={goToPage} />
                                </>
                            )}
                        </div>
                    )}
                </div>
            </div>
        </div>
    );
}

function PaginationFooter({ totalItems, currentPage, itemsPerPage, onPageChange }: any) {
    if (totalItems <= itemsPerPage) return null;
    const totalPages = Math.ceil(totalItems / itemsPerPage);
    return (
        <div className="px-6 py-4 border-t border-[var(--separator)] bg-[var(--fill-quaternary)] flex items-center justify-between">
            <p className="text-sm text-[var(--label-secondary)]">
                Showing <span className="font-bold text-[var(--label-primary)]">{totalItems > 0 ? (currentPage - 1) * itemsPerPage + 1 : 0}-{Math.min(currentPage * itemsPerPage, totalItems)}</span> of {totalItems} items
            </p>
            <div className="flex items-center gap-1">
                <button
                    style={{ width: 28, height: 28, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', borderRadius: 'var(--radius-sm)', border: '1px solid var(--hairline)', background: 'var(--fill-tertiary)', color: 'var(--label-secondary)', cursor: 'default', opacity: currentPage === 1 ? 0.4 : 1 }}
                    onClick={() => onPageChange(Math.max(1, currentPage - 1))} disabled={currentPage === 1}
                >
                    <ChevronLeft style={{ width: 14, height: 14 }} />
                </button>
                <div className="flex items-center gap-1">
                    {Array.from({ length: Math.min(5, totalPages) }, (_, i) => {
                        let pageNum;
                        if (totalPages <= 5) pageNum = i + 1;
                        else if (currentPage <= 3) pageNum = i + 1;
                        else if (currentPage >= totalPages - 2) pageNum = totalPages - 4 + i;
                        else pageNum = currentPage - 2 + i;
                        const isActive = currentPage === pageNum;
                        return (
                            <button
                                key={pageNum}
                                style={{ width: 28, height: 28, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', borderRadius: 'var(--radius-sm)', border: isActive ? 'none' : '1px solid var(--hairline)', background: isActive ? 'var(--blue)' : 'var(--fill-tertiary)', color: isActive ? '#fff' : 'var(--label-secondary)', fontSize: 12, fontWeight: 600, cursor: 'default' }}
                                onClick={() => onPageChange(pageNum)}
                            >
                                {pageNum}
                            </button>
                        );
                    })}
                </div>
                <button
                    style={{ width: 28, height: 28, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', borderRadius: 'var(--radius-sm)', border: '1px solid var(--hairline)', background: 'var(--fill-tertiary)', color: 'var(--label-secondary)', cursor: 'default', opacity: currentPage >= totalPages ? 0.4 : 1 }}
                    onClick={() => onPageChange(Math.min(totalPages, currentPage + 1))} disabled={currentPage >= totalPages}
                >
                    <ChevronRight style={{ width: 14, height: 14 }} />
                </button>
            </div>
        </div>
    );
}

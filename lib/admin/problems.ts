/* eslint-disable @typescript-eslint/no-explicit-any */
/** What is failing on the voice side of one workspace (developer portal → workspace → Problems). */

export type VoiceProblem = {
    key: string;
    kind: "call" | "agent" | "knowledge" | "credential" | "workflow";
    title: string;
    detail?: string | null;
    at?: string | null;
    fix?: { label: string; body: Record<string, unknown> };
};

const BAD_KB = new Set(["failed", "error"]);
const BAD_CRED = new Set(["invalid", "error", "failed", "expired"]);

/** Voice side of one workspace, from the data the workspace page already loads. Pure: tested on its own. */
export function voiceProblems(d: any): VoiceProblem[] {
    const out: VoiceProblem[] = [];
    for (const a of (d?.attempts ?? []) as any[]) {
        if (a.status !== "failed") continue;
        out.push({ key: `a-${a.id}`, kind: "call", title: `Call #${a.call_no ?? "?"} failed`, detail: a.error, at: a.updated_at, fix: { label: "Retry", body: { action: "retry_attempt", attemptId: a.id } } });
    }
    for (const g of (d?.agents ?? []) as any[]) {
        if (!g.last_error) continue;
        out.push({ key: `g-${g.id}`, kind: "agent", title: `Agent "${g.name}" has an error`, detail: g.last_error, at: g.updated_at, fix: { label: "Clear error", body: { action: "clear_agent_error", agentId: g.id } } });
    }
    for (const k of (d?.kb ?? []) as any[]) {
        if (!k.error && !BAD_KB.has(String(k.status))) continue;
        out.push({ key: `k-${k.id}`, kind: "knowledge", title: `Knowledge source "${k.title || k.url || k.kind}" didn't load`, detail: k.error, at: k.updated_at, fix: k.url ? { label: "Crawl again", body: { action: "recrawl_kb", sourceId: k.id } } : undefined });
    }
    for (const c of (d?.credentials ?? []) as any[]) {
        if (!c.last_error && !BAD_CRED.has(String(c.status))) continue;
        out.push({ key: `c-${c.provider}-${c.label ?? ""}`, kind: "credential", title: `${c.provider} key${c.label && c.label !== "default" ? ` (${c.label})` : ""} is not working`, detail: c.last_error, at: c.updated_at });
    }
    for (const r of (d?.runs ?? []) as any[]) {
        if (!/fail|error/i.test(String(r.status))) continue;
        out.push({ key: `r-${r.created_at}-${r.workflow}`, kind: "workflow", title: `Workflow ${r.workflow} (${r.event}) failed`, detail: r.summary, at: r.created_at });
    }
    return out.sort((a, b) => String(b.at ?? "").localeCompare(String(a.at ?? "")));
}


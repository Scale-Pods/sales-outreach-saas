/**
 * The WhatsApp analytics page's numbers, from the messages themselves. Pure, so the page's figures can be
 * tested. Sends are counted by message; replies by person, so a chatty lead isn't ten replies.
 */
import { enrolmentReason } from "./failures";
import { classifyReply } from "./notify-words";
import { REPLY_GROUPS, groupOf, isPositive, looksAutomatic, personGroup, wantsToBook, type ReplyGroup } from "./reply-groups";

export type OutRow = { status: string | null; contact: string | null; campaign_id: string | null; sent_at: string; error?: string | null; meta?: Record<string, any> | null };
export type InRow = { contact: string | null; campaign_id: string | null; sent_at: string; body?: string | null; meta?: Record<string, any> | null };
export type StoppedRow = { failure_category: string | null; last_error?: string | null; failure_code?: number | null };

export type Totals = { sent: number; delivered: number; read: number; failed: number; replied: number; positive: number; booking: number; ooo: number; auto: number; opted_out: number };
export type Breakdown = { key: string } & Totals;
export type WhatsAppAnalytics = {
    totals: Totals;
    previous: Totals | null;
    days: ({ day: string } & Pick<Totals, "sent" | "delivered" | "read" | "failed" | "replied" | "positive">)[];
    failures: { category: string; reason: string; guidance: string; count: number }[];
    stopped: { category: string; reason: string; count: number }[];
    groups: { group: ReplyGroup; count: number }[];
    campaigns: Breakdown[];
    steps: Breakdown[];
    countries: Breakdown[];
    /** more messages than the page counts at once: the figures cover the newest ones */
    truncated: boolean;
};

export const zero = (): Totals => ({ sent: 0, delivered: 0, read: 0, failed: 0, replied: 0, positive: 0, booking: 0, ooo: 0, auto: 0, opted_out: 0 });

/** How a reply was sorted: by the AI when it came in, or by its words for ones from before that. */
export function groupOfRow(r: InRow): ReplyGroup {
    const kept = r.meta?.reply?.group;
    if (REPLY_GROUPS.includes(kept)) return kept;
    const text = r.body || "";
    const auto = looksAutomatic(text);
    if (auto) return auto;
    const words = classifyReply(text);
    if (words.subtype === "ooo") return "ooo";
    if (words.subtype === "negative") return "not_interested";
    if (words.subtype === "meeting" || words.subtype === "callback") return "booking";
    if (words.subtype === "positive") return wantsToBook(text) ? "booking" : "positive";
    if (words.subtype === "question") return "question";
    return groupOf({ intent: "lead", autoProb: 0, text });
}

function countSend(t: Totals, status: string | null) {
    const s = String(status || "").toLowerCase();
    if (s === "failed") return void t.failed++;
    t.sent++;
    if (s === "delivered" || s === "read" || s === "replied") t.delivered++;
    if (s === "read" || s === "replied") t.read++;
}
function countPerson(t: Totals, g: ReplyGroup) {
    if (g === "ooo") return void t.ooo++;
    if (g === "auto") return void t.auto++;
    t.replied++;
    if (isPositive(g)) t.positive++;
    if (g === "booking") t.booking++;
    if (g === "opted_out") t.opted_out++;
}

/** The day a moment falls on, on the reader's calendar. */
export function dayIn(tz: string) {
    let f: Intl.DateTimeFormat;
    try {
        f = new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" });
    } catch {
        f = new Intl.DateTimeFormat("en-CA", { timeZone: "UTC", year: "numeric", month: "2-digit", day: "2-digit" });
    }
    return (at: string) => f.format(new Date(at));
}

export function computeAnalytics(input: { out: OutRow[]; replies: InRow[]; stopped: StoppedRow[]; tz: string; countryOf: (contact: string) => string | null; from?: string | null; to?: string | null; truncated?: boolean }): Omit<WhatsAppAnalytics, "previous"> {
    const totals = zero();
    const day = dayIn(input.tz);
    const days = new Map<string, Totals>();
    const by = { campaigns: new Map<string, Totals>(), steps: new Map<string, Totals>(), countries: new Map<string, Totals>() };
    const at = (m: Map<string, Totals>, k: string) => {
        let t = m.get(k);
        if (!t) m.set(k, (t = zero()));
        return t;
    };
    const failures = new Map<string, { category: string; reason: string; guidance: string; count: number }>();
    const countries = new Map<string, string>();
    const country = (contact: string | null) => {
        if (!contact) return "";
        let c = countries.get(contact);
        if (c === undefined) countries.set(contact, (c = input.countryOf(contact) ?? ""));
        return c;
    };
    /** the step a person last got from a campaign, for whom a reply counts */
    const lastStep = new Map<string, { at: string; step: string }>();

    for (const r of input.out) {
        const step = r.meta?.step_order ? String(r.meta.step_order) : "";
        for (const t of [totals, at(days, day(r.sent_at)), at(by.campaigns, r.campaign_id ?? ""), at(by.countries, country(r.contact)), ...(step ? [at(by.steps, step)] : [])]) countSend(t, r.status);
        if (step && r.status !== "failed") {
            const k = `${r.campaign_id}|${r.contact}`;
            const before = lastStep.get(k);
            if (!before || before.at < r.sent_at) lastStep.set(k, { at: r.sent_at, step });
        }
        if (r.status === "failed") {
            const why = enrolmentReason({ failure_code: r.meta?.error_code ?? null, failure_category: r.meta?.failure_category ?? null, last_error: r.error ?? null });
            const k = `${why.category}:${why.reason}`;
            const f = failures.get(k) ?? { category: why.category, reason: why.reason, guidance: why.guidance, count: 0 };
            f.count++;
            failures.set(k, f);
        }
    }

    // everything one person wrote back to one campaign counts once, on the day they first answered
    const people = new Map<string, { campaign: string; contact: string | null; first: string; groups: { at: string; g: ReplyGroup }[] }>();
    for (const r of input.replies) {
        const k = `${r.campaign_id}|${r.contact}`;
        const g = groupOfRow(r);
        const p = people.get(k);
        if (!p) people.set(k, { campaign: r.campaign_id ?? "", contact: r.contact, first: r.sent_at, groups: [{ at: r.sent_at, g }] });
        else {
            p.groups.push({ at: r.sent_at, g });
            if (r.sent_at < p.first) p.first = r.sent_at;
        }
    }
    const groups = new Map<ReplyGroup, number>();
    for (const [k, p] of people) {
        const g = personGroup(p.groups.sort((a, b) => (a.at < b.at ? -1 : 1)).map((x) => x.g));
        groups.set(g, (groups.get(g) ?? 0) + 1);
        const step = lastStep.get(k)?.step;
        for (const t of [totals, at(days, day(p.first)), at(by.campaigns, p.campaign), at(by.countries, country(p.contact)), ...(step ? [at(by.steps, step)] : [])]) countPerson(t, g);
    }

    const stopped = new Map<string, { category: string; reason: string; count: number }>();
    for (const r of input.stopped) {
        const category = r.failure_category || "other";
        // our own reasons only: what Meta refused is counted with the messages above
        const reason = ({ not_on_whatsapp: "No number of theirs is on WhatsApp", invalid: "No number of theirs is on WhatsApp", missing_field: "A value the message needs was missing", handoff: "Stopped by a person", marketing_opt_out: "They turned off marketing messages" } as Record<string, string>)[category] ?? "Meta refused the message";
        const s = stopped.get(reason) ?? { category: category === "invalid" ? "not_on_whatsapp" : category, reason, count: 0 };
        s.count++;
        stopped.set(reason, s);
    }

    // every day of the range has a point, so a quiet day shows as one
    const seen = [...days.keys()].sort();
    const start = input.from ? day(input.from) : seen[0];
    const end = input.to ? day(input.to) : (seen[seen.length - 1] ?? start);
    const line: WhatsAppAnalytics["days"] = [];
    if (start && end)
        for (let t = Date.parse(`${start}T12:00:00Z`), n = 0; t <= Date.parse(`${end}T12:00:00Z`) && n < 800; t += 86_400_000, n++) {
            const d = new Date(t).toISOString().slice(0, 10);
            const { sent, delivered, read, failed, replied, positive } = days.get(d) ?? zero();
            line.push({ day: d, sent, delivered, read, failed, replied, positive });
        }

    const list = (m: Map<string, Totals>) => [...m].map(([key, t]) => ({ key, ...t }));
    const bySends = (a: Breakdown, b: Breakdown) => b.sent + b.failed - (a.sent + a.failed) || b.replied - a.replied;
    return {
        totals,
        days: line,
        failures: [...failures.values()].sort((a, b) => b.count - a.count),
        stopped: [...stopped.values()].sort((a, b) => b.count - a.count),
        groups: REPLY_GROUPS.filter((g) => groups.get(g)).map((group) => ({ group, count: groups.get(group)! })),
        campaigns: list(by.campaigns).filter((c) => c.key).sort(bySends),
        steps: list(by.steps).sort((a, b) => Number(a.key) - Number(b.key)),
        countries: list(by.countries).sort(bySends),
        truncated: Boolean(input.truncated),
    };
}

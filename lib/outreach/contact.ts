/**
 * The two shared checks every channel uses.
 *
 *   mayContact()          right before a message or call: may this person be contacted on this channel now?
 *   recordContactEvent()  when something comes in: the person replied, or opted out.
 *
 * The rules, first match wins: opted out (nothing more on any channel), bad address (that address only),
 * replied (follow-ups stop on every channel), a teammate took over or the lead is paused, then an
 * Outreach's own limits (one message a day, WhatsApp only while the email is unopened).
 *
 * Voice plugs into the same two: mayContact({ channel: "voice", … }) before a call and
 * recordContactEvent({ channel: "voice", … }) after one that counts. Nothing in voice calls them yet.
 *
 * Both throw when the database can't be read. A sender that gets an error must not send.
 */
import { cleanEmail, cleanPhone, findPerson, type Person, type PersonRef } from "./person";
import { isNotSetUp, type Filter, type Store } from "./store";

export type Channel = "email" | "whatsapp" | "voice";
export type StopReason = "opted_out" | "bad_address" | "replied" | "hold" | "paused" | "daily_limit" | "not_needed";
export type MayContact = { ok: true } | { ok: false; reason: StopReason; message: string; until?: string | null };

export type OutreachRules = {
    /** outreach messages one person may get in a day, over all channels; 0 means no limit */
    daily_limit?: number;
    /** WhatsApp steps go only to people who haven't opened the outreach's email */
    whatsapp_if_email_unopened?: boolean;
};

export type MayContactInput = PersonRef & {
    workspaceId: string;
    channel: Channel;
    /** when this person joined the campaign: a reply since then stops it */
    enrolledAt?: string | null;
    /** the campaign's own "stop when they reply" switch */
    stopOnReply?: boolean | null;
    /** a follow-up written for someone who already replied (email subsequences) */
    afterReply?: boolean;
    outreachId?: string | null;
    timezone?: string | null;
    now?: Date;
};

const stop = (reason: StopReason, message: string, until?: string | null): MayContact => ({ ok: false, reason, message, until });
const domainOf = (email: string) => email.split("@")[1] ?? "";
const uniq = (xs: string[]) => [...new Set(xs.filter(Boolean))];

/** A table that isn't there yet (its script hasn't run) has nothing in it; any other failure is a failure. */
async function ifSetUp<T>(table: string, run: () => Promise<T[]>): Promise<T[]> {
    try {
        return await run();
    } catch (e) {
        if (isNotSetUp(e, table)) return [];
        throw e;
    }
}

type Block = { value: string; type: string; reason?: string | null; resubscribed_at?: string | null };

async function activeBlocks(store: Store, workspaceId: string, values: string[]): Promise<Block[]> {
    if (!values.length) return [];
    const rows = await store.select<Block>("global_blocklist", "*", [["workspace_id", "eq", workspaceId], ["value", "in", uniq(values)]]);
    return rows.filter((r) => !r.resubscribed_at);
}

async function optedOut(store: Store, workspaceId: string, channel: Channel, person: Person, target: string | null): Promise<MayContact | null> {
    // an office number several people share says nothing about another person's email
    const counts = (address: string) => !(channel === "email" && person.sharedPhones.includes(address));
    const addresses = uniq([...person.emails, ...person.phones]).filter(counts);
    const blocks = await activeBlocks(store, workspaceId, [...addresses, ...person.emails.map(domainOf)]);
    for (const b of blocks) {
        // a bounce is about that one mailbox: the person can still be reached another way
        if (b.reason === "hard_bounce") {
            if (channel === "email" && target && b.value === target) return stop("bad_address", "This email address bounced.");
            continue;
        }
        return stop("opted_out", "They opted out or are on your blocklist.");
    }
    if (!addresses.length) return null;
    // an opt-out recorded while another of their addresses was known still counts, until it is unblocked
    const events = await ifSetUp<{ origin_address: string | null; address: string }>("contact_events", () =>
        store.select("contact_events", "origin_address,address", [["workspace_id", "eq", workspaceId], ["kind", "eq", "opt_out"], ["address", "in", addresses]], { limit: 100 }),
    );
    const origins = uniq(events.map((e) => e.origin_address ?? e.address));
    if (origins.length && (await activeBlocks(store, workspaceId, origins)).some((b) => b.reason !== "hard_bounce")) {
        return stop("opted_out", "They opted out.");
    }
    return null;
}

/** Midnight today in a time zone, as an instant. */
export function dayStart(timezone: string, now = new Date()): Date {
    let zone = timezone || "UTC";
    try {
        new Intl.DateTimeFormat("en-GB", { timeZone: zone });
    } catch {
        zone = "UTC";
    }
    const parts = new Intl.DateTimeFormat("en-GB", { timeZone: zone, hourCycle: "h23", hour: "2-digit", minute: "2-digit", second: "2-digit" }).formatToParts(now);
    const n = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0);
    return new Date(now.getTime() - ((n("hour") * 3600 + n("minute") * 60 + n("second")) * 1000 + now.getMilliseconds()));
}

async function sentToday(store: Store, workspaceId: string, person: Person, since: string): Promise<number> {
    const [emails, whatsapps] = await Promise.all([
        person.ownLeadIds.length
            ? store.select<{ sent_by_user_id?: string | null }>("messages", "id,sent_by_user_id", [["workspace_id", "eq", workspaceId], ["lead_id", "in", person.ownLeadIds], ["direction", "eq", "outbound"], ["received_at", "gte", since]], { limit: 50 })
            : Promise.resolve([]),
        person.phones.length
            ? ifSetUp<{ id: string }>("channel_messages", () =>
                  store.select("channel_messages", "id", [["workspace_id", "eq", workspaceId], ["channel", "eq", "whatsapp"], ["direction", "eq", "outbound"], ["message_type", "eq", "template"], ["status", "neq", "failed"], ["contact", "in", person.phones], ["sent_at", "gte", since]], { limit: 50 }),
              )
            : Promise.resolve([]),
    ]);
    // what a teammate wrote by hand isn't outreach
    return emails.filter((m) => !m.sent_by_user_id).length + whatsapps.length;
}

async function openedTheEmail(store: Store, workspaceId: string, outreachId: string, leadIds: string[]): Promise<boolean> {
    const campaigns = await store.select<{ id: string }>("campaigns", "id", [["workspace_id", "eq", workspaceId], ["outreach_id", "eq", outreachId], ["channel", "eq", "email"]]);
    if (!campaigns.length || !leadIds.length) return false;
    const enrolments = await store.select<{ id: string }>("campaign_leads", "id", [["campaign_id", "in", campaigns.map((c) => c.id)], ["lead_id", "in", leadIds]]);
    if (!enrolments.length) return false;
    const opens = await store.select("email_tracking_events", "id", [["campaign_lead_id", "in", enrolments.map((e) => e.id)], ["event_type", "eq", "open"], ["is_bot", "eq", false]], { limit: 1 });
    return opens.length > 0;
}

export async function mayContact(store: Store, input: MayContactInput): Promise<MayContact> {
    const now = input.now ?? new Date();
    const ws = input.workspaceId;
    const person = await findPerson(store, ws, input);
    const addresses = uniq([...person.emails, ...person.phones]);

    const out = await optedOut(store, ws, input.channel, person, cleanEmail(input.email));
    if (out) return out;

    if (!input.afterReply && input.stopOnReply !== false && input.enrolledAt && addresses.length) {
        const replies = await ifSetUp("contact_events", () =>
            store.select("contact_events", "id", [["workspace_id", "eq", ws], ["kind", "eq", "reply"], ["address", "in", addresses], ["occurred_at", "gte", input.enrolledAt!]], { limit: 1 }),
        );
        if (replies.length) return stop("replied", "They replied.");
    }

    if (input.outreachId && person.ownLeadIds.length) {
        const paused = await ifSetUp<{ paused: boolean }>("outreach_leads", () =>
            store.select("outreach_leads", "paused", [["workspace_id", "eq", ws], ["outreach_id", "eq", input.outreachId!], ["lead_id", "in", person.ownLeadIds]]),
        );
        if (paused.some((p) => p.paused)) return stop("paused", "Paused for this lead.");
    }

    if (addresses.length) {
        const holds = await ifSetUp<{ until: string | null }>("contact_holds", () =>
            store.select("contact_holds", "until", [["workspace_id", "eq", ws], ["contact", "in", addresses], ["released_at", "is_null"]]),
        );
        const active = holds.filter((h) => h.until === null || Date.parse(h.until) > now.getTime());
        if (active.length) {
            // the longest one decides
            const until = active.some((h) => h.until === null) ? null : active.map((h) => h.until!).sort().at(-1)!;
            return stop("hold", "A teammate took over this conversation.", until);
        }
    }

    if (input.outreachId) {
        const [outreach] = await ifSetUp<{ rules: OutreachRules | null; status: string }>("outreaches", () =>
            store.select("outreaches", "rules,status", [["workspace_id", "eq", ws], ["id", "eq", input.outreachId!]], { limit: 1 }),
        );
        if (outreach?.status === "paused") return stop("paused", "The outreach is paused.");
        const rules = outreach?.rules ?? {};
        if (input.channel === "whatsapp" && rules.whatsapp_if_email_unopened && (await openedTheEmail(store, ws, input.outreachId, person.ownLeadIds))) {
            return stop("not_needed", "They opened the email, so WhatsApp isn't needed.");
        }
        const limit = Number(rules.daily_limit) || 0;
        if (limit > 0) {
            const since = dayStart(input.timezone || "UTC", now);
            if ((await sentToday(store, ws, person, since.toISOString())) >= limit) {
                return stop("daily_limit", "They already got today's message.", new Date(since.getTime() + 86_400_000 + 60_000).toISOString());
            }
        }
    }
    return { ok: true };
}

export type ContactEvent = PersonRef & {
    workspaceId: string;
    channel: Channel;
    kind: "reply" | "opt_out";
    campaignId?: string | null;
    /** the enrolment they answered: the engine that got the reply already handles that one */
    campaignLeadId?: string | null;
    at?: string | null;
    /** something that names this event (a message id), so a second delivery adds nothing */
    key?: string | null;
};

const CHANNEL_NAME: Record<Channel, string> = { email: "email", whatsapp: "WhatsApp", voice: "a call" };

type Enrolment = { id: string; campaign_id: string; lead_id: string; status: string; next_send_at: string | null; created_at?: string | null; subsequence_id?: string | null };

export async function recordContactEvent(store: Store, event: ContactEvent): Promise<{ stopped: number }> {
    const ws = event.workspaceId;
    const person = await findPerson(store, ws, event);
    const at = event.at || new Date().toISOString();
    const origin = event.channel === "email" ? (cleanEmail(event.email) ?? person.emails[0] ?? null) : (cleanPhone(event.phone) ?? person.phones[0] ?? null);

    // an opt-out from an office number is about that number, not about everyone who sits next to it
    const sharedOptOut = event.kind === "opt_out" && origin !== null && person.sharedPhones.includes(origin);
    const addresses = sharedOptOut
        ? [origin!]
        : uniq([...person.emails, ...person.phones.filter((p) => event.kind === "reply" || !person.sharedPhones.includes(p))]);
    const key = event.key || `${event.channel}:${event.kind}:${origin}:${at}`;
    try {
        await store.insert(
            "contact_events",
            addresses.map((address) => ({
                workspace_id: ws,
                event_key: key,
                address,
                origin_address: event.kind === "opt_out" ? origin : null,
                channel: event.channel,
                kind: event.kind,
                lead_id: event.leadId ?? person.ownLeadIds[0] ?? null,
                campaign_id: event.campaignId ?? null,
                occurred_at: at,
            })),
            "workspace_id,event_key,address",
        );
    } catch (e) {
        // the record is a second line of defence: the campaigns are still stopped below
        if (!isNotSetUp(e, "contact_events")) console.error("[outreach] event not saved:", (e as Error)?.message);
    }

    const leadIds = sharedOptOut ? (event.leadId ? [event.leadId] : []) : event.kind === "reply" ? person.leadIds : person.ownLeadIds;
    if (!leadIds.length) return { stopped: 0 };
    const enrolments = await store.select<Enrolment>("campaign_leads", "*", [["workspace_id", "eq", ws], ["lead_id", "in", leadIds], ["status", "in", ["pending", "queued", "sent"]]], { limit: 500 });
    if (!enrolments.length) return { stopped: 0 };
    const campaigns = await store.select<{ id: string; stop_on_reply?: boolean | null; voice_enabled?: boolean | null }>("campaigns", "*", [["workspace_id", "eq", ws], ["id", "in", uniq(enrolments.map((e) => e.campaign_id))]]);
    const byId = new Map(campaigns.map((c) => [c.id, c]));
    const reply = event.kind === "reply";
    const ids = enrolments
        .filter((en) => {
            const campaign = byId.get(en.campaign_id);
            // voice campaigns are the voice engine's to stop
            if (!campaign || campaign.voice_enabled) return false;
            // nothing left to send
            if (en.status === "sent" && !en.next_send_at) return false;
            if (!reply) return true;
            if (en.id === event.campaignLeadId || en.subsequence_id || campaign.stop_on_reply === false) return false;
            // an old message synced late doesn't stop a campaign they joined after writing it
            return !en.created_at || Date.parse(en.created_at) <= Date.parse(at);
        })
        .map((en) => en.id);
    if (!ids.length) return { stopped: 0 };
    const now = new Date().toISOString();
    const patch: Record<string, unknown> = {
        status: reply ? "replied" : "unsubscribed",
        next_send_at: null,
        last_error: `Stopped: they ${reply ? "replied" : "opted out"} on ${CHANNEL_NAME[event.channel]}.`,
        updated_at: now,
    };
    const filters: Filter[] = [["id", "in", ids], ["status", "in", ["pending", "queued", "sent"]]];
    const done = await store.update("campaign_leads", patch, filters);
    return { stopped: done.length };
}

/** The same, for the places that must go on whatever happens: an error is logged and nothing else. */
export async function noteContactEvent(store: Store, event: ContactEvent): Promise<void> {
    try {
        await recordContactEvent(store, event);
    } catch (e) {
        console.error(`[outreach] could not record a ${event.kind}:`, (e as Error)?.message);
    }
}

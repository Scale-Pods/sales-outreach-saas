/**
 * ScalePods Sales OS — local demo data layer.
 *
 * This is the single source of sample data used by every API route while the
 * workspace is in demo mode. No external database, credentials or network calls
 * are involved. When a new backend is connected, only the API routes need to be
 * pointed at it — UI components never read this file directly.
 */

const FIRST_NAMES = [
    'Ayesha', 'Rahul', 'Olivia', 'Marcus', 'Priya', 'Daniel', 'Sara', 'Imran',
    'Emily', 'Karan', 'Nadia', 'James', 'Fatima', 'Arjun', 'Leila', 'Tom',
    'Meera', 'Omar', 'Sofia', 'Vikram', 'Hana', 'Ali', 'Chloe', 'Rohan',
];

const LAST_NAMES = [
    'Sharma', 'Bennett', 'Khan', 'Patel', 'Miller', 'Rahman', 'Cooper', 'Verma',
    'Hassan', 'Wright', 'Mehta', 'Al-Farsi', 'Singh', 'Davis', 'Nair', 'Burke',
];

const COMPANIES = [
    'Northline Labs', 'Bloom Analytics', 'Vertex Cloud', 'Harbor Digital',
    'Cedar Systems', 'Prime Robotics', 'Skyline Ventures', 'Orion Group',
    'Westbridge AI', 'Lumen Health', 'Atlas Logistics', 'Juniper Finance',
];

const ROUTES = ['commercial', 'business', 'residential'] as const;
const STATUS_VALUES = ['New Lead', 'Contacted', 'Qualified', 'Proposal Sent', 'Won'];
const STAGE_VALUES = ['New', 'Engaged', 'Interested', 'Demo Scheduled', 'Negotiation'];
const WA_SENTIMENTS = ['hot', 'warm', 'neutral', 'cold'];
const EMAIL_SENTIMENTS = [
    'neutral | Status: Expression Of Interest',
    'positive | Status: Demo Scheduled',
    'curious | Status: Callback Requested',
    'neutral',
    'negative | Status: Not Interested',
];
const CALL_SENTIMENTS = [
    'Positive | Status: Demo Scheduled',
    'Curious | Status: Callback Requested',
    'Neutral | Status: Follow-up',
    'Negative | Status: Not Interested',
];

/** Small deterministic PRNG so the demo data is stable between renders. */
function rnd(seed: number): number {
    const x = Math.sin(seed * 12.9898 + 78.233) * 43758.5453;
    return x - Math.floor(x);
}

function daysAgoISO(days: number, hour = 10, minute = 0): string {
    const d = new Date();
    d.setDate(d.getDate() - days);
    d.setHours(hour, minute, 0, 0);
    return d.toISOString();
}

function pick<T>(arr: readonly T[], seed: number): T {
    return arr[Math.floor(rnd(seed) * arr.length) % arr.length];
}

export interface DemoLeadRow {
    id: string;
    lead_id: string;
    crm_id: string;
    full_name: string;
    first_name: string;
    last_name: string;
    email: string;
    phone: string;
    company_name: string;
    lead_source: string;
    Property_Finder: string;
    lead_status: string;
    lead_stage: string;
    call_route: string;
    wa_sentiment: string;
    email_sentiment: string;
    created_at: string;
    last_activity: string;
    updated_at: string;
    [key: string]: any;
}

/** 72 realistic leads spread across the last 45 days. */
export function getMockLeadRows(): DemoLeadRow[] {
    const rows: DemoLeadRow[] = [];
    const today = new Date();

    for (let i = 0; i < 72; i++) {
        const createdDays = Math.floor(rnd(i + 1) * 45);
        const created = daysAgoISO(createdDays, 8 + (i % 9), (i * 7) % 60);
        const first = FIRST_NAMES[i % FIRST_NAMES.length];
        const last = LAST_NAMES[(i * 5) % LAST_NAMES.length];
        const emailSteps = i % 7 === 0 ? 1 : i % 3 === 0 ? 3 : 2;
        const waSteps = i % 4 === 0 ? 1 : 2;
        const repliedEmail = i % 3 !== 1;
        const repliedWa = i % 4 !== 2;
        const sentiment = EMAIL_SENTIMENTS[i % EMAIL_SENTIMENTS.length];
        const route = ROUTES[i % ROUTES.length];
        const lead: DemoLeadRow = {
            id: `demo-lead-${i + 1}`,
            lead_id: `DL-${1000 + i}`,
            crm_id: `CRM-${2000 + i}`,
            full_name: `${first} ${last}`,
            first_name: first,
            last_name: last,
            email: `${first.toLowerCase()}.${last.toLowerCase()}@example.com`,
            phone: `+971 5${(i % 10)} ${100 + i} ${1000 + (i % 899)}`,
            company_name: COMPANIES[i % COMPANIES.length],
            designation: 'Business Owner',
            lead_source: i % 5 === 0 ? 'Website Form' : i % 5 === 1 ? 'Referral' : 'Partner Network',
            Property_Finder: i % 6 === 0 ? 'Yes' : 'No',
            lead_status: STATUS_VALUES[i % STATUS_VALUES.length],
            lead_stage: STAGE_VALUES[i % STAGE_VALUES.length],
            call_route: route,
            wa_sentiment: WA_SENTIMENTS[i % WA_SENTIMENTS.length],
            email_sentiment: sentiment,
            created_at: created,
            last_activity: daysAgoISO(Math.max(0, createdDays - 2), 14, 20),
            updated_at: daysAgoISO(Math.max(0, createdDays - 2), 14, 20),
            ai_score: 55 + ((i * 7) % 45),
        };

        for (let s = 1; s <= emailSteps; s++) {
            const sent = daysAgoISO(Math.max(0, createdDays - s), 9 + s, 12);
            lead[`email_${s}`] = JSON.stringify({
                subject: `A quick idea for ${lead.company_name}`,
                body: `Hi ${first}, following up on your enquiry with ScalePods Sales OS.`,
                timestamp: sent,
            });
            lead[`email_${s}_status`] = 'Sent';
            lead[`email_${s}_sent_at`] = sent;
        }

        if (repliedEmail) {
            const replyAt = daysAgoISO(Math.max(0, createdDays - 1), 11, 45);
            lead.email_reply_track = `Replied | ${replyAt}`;
            lead.email_conversation = JSON.stringify([
                { role: 'assistant', message: `Hi ${first}, following up on your enquiry.`, date: daysAgoISO(createdDays, 9, 12) },
                { role: 'user', message: 'Thanks — please send me the details.', date: replyAt },
            ]);
        }

        for (let s = 1; s <= waSteps; s++) {
            const sent = daysAgoISO(Math.max(0, createdDays - s), 10 + s, 30);
            lead[`wa_${s}`] = `Hi ${first}, this is the ScalePods AI assistant following up on your enquiry.`;
            lead[`wa_${s}_status`] = 'sent';
            lead[`wa_${s}_sent_at`] = sent;
        }

        const conversation: any[] = [];
        for (let s = 1; s <= waSteps; s++) {
            conversation.push({
                role: 'assistant',
                message: `Hi ${first}, following up on your enquiry.`,
                date: lead[`wa_${s}_sent_at`],
            });
        }
        if (repliedWa) {
            conversation.push({
                role: 'user',
                message: 'Yes, I would like to hear more.',
                date: daysAgoISO(Math.max(0, createdDays - 1), 12, 5),
            });
            lead.whatsapp_reply_track = 'Replied';
        }
        lead.whatsapp_conversation = JSON.stringify(conversation);

        const callCount = i % 5 === 0 ? 0 : i % 3 === 0 ? 2 : 1;
        for (let c = 1; c <= callCount; c++) {
            const callDays = Math.max(0, createdDays - c);
            lead[`call_${c}_date`] = daysAgoISO(callDays, 15, c * 10);
            lead[`call_${c}_status`] = 'Completed';
            lead[`call_${c}_sentiment`] = CALL_SENTIMENTS[(i + c) % CALL_SENTIMENTS.length];
            lead[`call_${c}_note`] = 'AI agent logged the conversation and set a follow-up.';
        }

        rows.push(lead);
    }

    // Keep rows newest-first, matching the API's previous ordering.
    return rows.sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
}

export interface DemoCall {
    id: string;
    startedAt: string;
    durationSeconds: number;
    durationMinutes: number;
    costValue: number;
    cost: string;
    agentCost: number;
    telephonyCost: number;
    phone: string;
    dialCode: string;
    name: string;
    leadId: string | null;
    crmId: string | null;
    leadStatus: string | null;
    leadStage: string | null;
    callSummary: string;
    transcript: string;
    recordingUrl: string;
    status: string;
    endedReason: string;
    type: 'Inbound' | 'Outbound';
    isInbound: boolean;
    country: string;
    source: string;
    vapiAccount: string;
    vapiPipeline: string;
    vapiStage: string;
    vapiStatus: string;
    assistantId: string;
    phoneNumber: string;
    sentiment: string;
    isPositive: boolean;
    note: string;
    callRoute: string;
    isNoAnswer: boolean;
    breakdown: { agent: number; telephony: number; total: number };
    raw: Record<string, any>;
}

const SUMMARIES = [
    'Lead confirmed interest and requested a callback.',
    'AI agent qualified the lead and booked a demo.',
    'Conversation ended with a request for more information.',
    'No answer after three rings. Follow-up scheduled.',
    'Lead asked for pricing and a proposal by email.',
];

/** Normalised call log objects — the exact shape the existing UI consumes. */
export function getMockCalls(from?: Date | string | null, to?: Date | string | null): DemoCall[] {
    const leads = getMockLeadRows();
    const fromMs = from ? new Date(from).getTime() : NaN;
    const toRaw = to ? new Date(to).getTime() : NaN;
    const toMs = !isNaN(toRaw) && new Date(to as any).getUTCHours() === 0 ? toRaw + 86399999 : toRaw;
    const calls: DemoCall[] = [];

    let n = 0;
    for (const lead of leads) {
        const perLead = n % 5 === 0 ? 2 : 1;
        for (let c = 0; c < perLead; c++) {
            const seed = n * 13 + c * 7;
            const days = Math.floor(rnd(seed + 3) * 45);
            const started = daysAgoISO(days, 9 + (n % 10), (n * 11) % 60);
            const startedMs = new Date(started).getTime();
            if (!isNaN(fromMs) && startedMs < fromMs) continue;
            if (!isNaN(toMs) && startedMs > toMs) continue;

            const noAnswer = n % 6 === 4;
            const durationSeconds = noAnswer ? 0 : 45 + Math.floor(rnd(seed + 11) * 420);
            const agentCost = noAnswer ? 0 : Math.round((0.08 + durationSeconds / 60 * 0.12) * 1000) / 1000;
            const telephony = noAnswer ? 0 : Math.round(durationSeconds / 60 * 0.018 * 10000) / 10000;
            const total = Math.round((agentCost + telephony) * 10000) / 10000;
            const endedReason = noAnswer ? 'no-answer' : n % 7 === 3 ? 'customer-ended-call' : 'assistant-ended-call';
            const sentiment = CALL_SENTIMENTS[(n + c) % CALL_SENTIMENTS.length];
            const isPositive = sentiment.toLowerCase().includes('positive');

            calls.push({
                id: `demo-call-${n + 1}-${c + 1}`,
                startedAt: started,
                durationSeconds,
                durationMinutes: Math.round(durationSeconds / 60 * 100) / 100,
                costValue: total,
                cost: `$${total.toFixed(3)}`,
                agentCost,
                telephonyCost: telephony,
                phone: lead.phone,
                dialCode: lead.phone.startsWith('+971') ? '+971' : '+1',
                name: lead.full_name,
                leadId: lead.lead_id,
                crmId: lead.crm_id,
                leadStatus: lead.lead_status,
                leadStage: lead.lead_stage,
                callSummary: SUMMARIES[n % SUMMARIES.length],
                transcript: `Agent: Hi ${lead.first_name}, thanks for your interest. How can I help today?\nLead: I'd like to know more about what you offer.`,
                recordingUrl: '',
                status: noAnswer ? endedReason : 'answered',
                endedReason,
                type: n % 8 === 2 ? 'Inbound' : 'Outbound',
                isInbound: n % 8 === 2,
                country: n % 8 === 2 ? 'AE' : 'US',
                source: 'vapi',
                vapiAccount: n % 3 === 0 ? 'B2B' : 'B2C',
                vapiPipeline: 'Sales Outreach',
                vapiStage: lead.lead_stage,
                vapiStatus: endedReason,
                assistantId: `demo-assistant-${(n % 3) + 1}`,
                phoneNumber: 'Unknown',
                sentiment,
                isPositive,
                note: 'Logged by ScalePods AI agent',
                callRoute: lead.call_route,
                isNoAnswer: noAnswer,
                breakdown: { agent: agentCost, telephony, total },
                raw: { id: `demo-call-${n + 1}-${c + 1}`, startedAt: started, lead_id: lead.lead_id, isInbound: n % 8 === 2 },
            });
            n++;
        }
        n++;
    }
    return calls.sort((a, b) => new Date(b.startedAt).getTime() - new Date(a.startedAt).getTime());
}

export function getMockLeadRowById(id: string): DemoLeadRow | undefined {
    return getMockLeadRows().find(l => l.id === id || l.lead_id === id || l.crm_id === id);
}

export function getMockCallById(id: string): DemoCall | undefined {
    return getMockCalls().find(c => c.id === id || c.raw?.id === id);
}

/** Workspace counters shown in the Settings page (demo values). */
export const MOCK_USAGE = {
    messagesSent: 1284,
    emailDelivered: 3962,
    callsHandled: 486,
    aiActions: 8940,
    aiBudget: 12000,
};

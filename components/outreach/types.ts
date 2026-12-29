import type { OutreachRow } from "./list";

export type Channel = "email" | "whatsapp";
export type Enrolment = { status: string; step: number; next_send_at: string | null; note: string | null } | null;
export type Lead = {
    id: string;
    name: string;
    company: string | null;
    paused: boolean;
    has_email: boolean;
    email: string | null;
    phone: string | null;
    has_phone: boolean;
    channels: Partial<Record<Channel, Enrolment>>;
};
export type StepSummary = { delay_days: number; delay_hours: number; /** the email's subject, or the WhatsApp template */ title: string };
export type Campaign = { id: string; name: string; channel: Channel; status: string; total: number; waiting: number; replied: number; unsubscribed: number; failed: number; no_address: number; /** what still has to be written before it can start */ missing: string | null; steps: StepSummary[] };
export type Rules = { daily_limit?: number; whatsapp_if_email_unopened?: boolean; start_day?: Partial<Record<Channel, number>> };
export type Detail = { outreach: OutreachRow & { rules: Rules }; campaigns: Campaign[]; total: number; page: number; page_size: number; leads: Lead[] };
export type StudioTab = "overview" | "email" | "whatsapp" | "leads";

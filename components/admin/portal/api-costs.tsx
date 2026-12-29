"use client";

import { DollarSign, Receipt } from "lucide-react";
import { Callout, EmptyState, PageHeader, StatCard } from "@/components/saas/ui";
import { DateRangePicker, useDateRange } from "@/components/ui/date-range-picker";
import { CostPanel } from "@/components/voice/costs/cost-panel";
import { ACCENT, Loading, Row, Section, Table, useAdminData } from "./kit";

type Group = { name: string; calls: number; input: number; output: number; cost: number; unpriced: number };
type Platform = { missing: boolean; total: number; calls: number; byProvider: Group[]; byModel: Group[]; byFeature: Group[]; byDay: Group[] };
type Bill = { provider: string; env: string; configured: boolean; total: number | null; error: string | null; items: { name: string; cost: number }[] };

const FEATURES: Record<string, string> = {
    "assistant.chat": "Help chatbot",
    "voice.prompt_writer": "Ask AI: agent script",
    "voice.analysis_setup": "Ask AI: call analysis setup",
    "voice.llm_eval": "Call evaluation",
    "email.ops_agent": "Email assistant",
    "email.reply_agent": "Email reply agent",
    "email.reply_draft": "Email reply drafts",
    "email.reply_classifier": "Email reply sorting",
    "email.decision": "Email checks and scoring",
    "email.deliverability": "Deliverability summary",
    "email.polish": "Email polish",
    "email.transcribe": "Audio transcription",
    "leads.search": "Lead search",
};

const usd = (n: number) => `$${n.toFixed(n && n < 1 ? 4 : 2)}`;

function Groups({ title, rows, label = (n) => n }: { title: string; rows: Group[]; label?: (name: string) => string }) {
    return (
        <Section title={title}>
            <Table info={{
                    "AI calls": "Requests sent to an AI model.",
                    "Tokens in": "Text sent to the model, counted in tokens (about three quarters of a word each).",
                    "Tokens out": "Text the model wrote back, in tokens.",
                    Cost: "Worked out from the provider's list price. Unpriced calls used a model with no price set.",
                }} head={["Name", "AI calls", "Tokens in", "Tokens out", "Cost"]} min={560} pageSize={10} empty="No AI calls recorded in this period.">
                {rows.map((g) => (
                    <Row key={g.name} cells={[label(g.name), g.calls, g.input.toLocaleString(), g.output.toLocaleString(), `${usd(g.cost)}${g.unpriced ? ` (${g.unpriced} unpriced)` : ""}`]} />
                ))}
            </Table>
        </Section>
    );
}

const Missing = () => (
    <Callout tone="amber" title="Usage is not being recorded yet">
        Run supabase/migrations/shared/20261214_ai_usage_log.sql in the Supabase SQL editor. Recording starts from then.
    </Callout>
);

/** Developer portal → API costs: what the platform's own OpenAI and Claude keys are spending. */
export function ApiCosts() {
    const { query } = useDateRange();
    const { data: d, error } = useAdminData<{ platform: Platform; byWorkspace: Group[]; billed: Bill[] }>(`/api/admin/costs?${query}`);

    return (
        <div className="space-y-6">
            <PageHeader icon={Receipt} accent={ACCENT} title="API costs" description="What your own OpenAI and Claude keys are spending. Clients' own AI keys are not included." actions={<DateRangePicker />} />
            {error ? (
                <EmptyState icon={DollarSign} title="Could not load costs" description={error} />
            ) : !d ? (
                <Loading />
            ) : (
                <>
                    {d.platform.missing && <Missing />}
                    <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
                        <StatCard info="What the app counted for the chosen dates on ScalePods' own AI keys. It does not include lead data, e-mail checking or telephone fees." label="Recorded by the app" value={usd(d.platform.total)} icon={DollarSign} accent="rgb(var(--warning))" hint={`${d.platform.calls} AI calls, at list prices`} />
                        {d.billed.map((b) => (
                            <StatCard
                                key={b.provider}
                                label={`${b.provider} bill`}
                                info="The amount the provider itself reports for these dates. It needs an admin key."
                                value={b.total === null ? "—" : usd(b.total)}
                                icon={Receipt}
                                accent={ACCENT}
                                hint={!b.configured ? `Add ${b.env} to see it` : (b.error ?? "As billed by the provider")}
                            />
                        ))}
                    </div>
                    {d.billed.some((b) => !b.configured) && (
                        <Callout tone="blue" title="To see the providers' real bills">
                            Create an admin key in the OpenAI and Claude consoles (organisation settings), add them in Vercel as OPENAI_ADMIN_KEY and ANTHROPIC_ADMIN_KEY, then redeploy. Normal API keys cannot read costs.
                        </Callout>
                    )}
                    <Groups title="By provider" rows={d.platform.byProvider} />
                    <Groups title="By feature" rows={d.platform.byFeature} label={(n) => FEATURES[n] ?? n} />
                    <Groups title="By model" rows={d.platform.byModel} />
                    <Groups title="By workspace" rows={d.byWorkspace} />
                    <Groups title="By day" rows={d.platform.byDay} />
                    {d.billed.filter((b) => b.items.length).map((b) => (
                        <Section key={b.provider} title={`${b.provider} bill, by line`}>
                            <Table info={{ Line: "The item as the provider names it on its bill." }} head={["Line", "Cost"]} min={420} pageSize={10}>
                                {b.items.map((i) => (
                                    <Row key={i.name} cells={[i.name, usd(i.cost)]} />
                                ))}
                            </Table>
                        </Section>
                    ))}
                </>
            )}
        </div>
    );
}

/** The "Costs" tab of one client workspace. */
export function WorkspaceCosts({ id }: { id: string }) {
    const { query } = useDateRange();
    const url = `/api/admin/costs?workspace=${id}&${query}`;
    const { data: d } = useAdminData<{ platform: Platform }>(`${url}&calls=0`);

    return (
        <div className="space-y-5">
            <div className="flex justify-end">
                <DateRangePicker />
            </div>
            {d?.platform.missing && <Missing />}
            {d && !d.platform.missing && (
                <Groups title={`AI this workspace used on your keys: ${usd(d.platform.total)}`} rows={d.platform.byFeature} label={(n) => FEATURES[n] ?? n} />
            )}
            <Section title="Call costs on their own accounts">
                <CostPanel url={url} pick="voice" />
            </Section>
        </div>
    );
}

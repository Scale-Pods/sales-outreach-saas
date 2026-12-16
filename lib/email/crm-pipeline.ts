/**
 * Shared CRM pipeline rules, used by the deals API and the CRM screen so the
 * numbers and the hover text always agree.
 */
export const CRM_DEAL_STAGES = [
  'lead',
  'interested',
  'meeting_booked',
  'meeting_completed',
  'proposal_sent',
  'won',
  'lost',
] as const;

export type CrmDealStage = (typeof CRM_DEAL_STAGES)[number];

export const OPEN_DEAL_STAGES: ReadonlySet<string> = new Set([
  'lead',
  'interested',
  'meeting_booked',
  'meeting_completed',
  'proposal_sent',
]);

/** Chance that a deal in this stage closes as won. */
export const STAGE_WIN_PROBABILITY: Record<CrmDealStage, number> = {
  lead: 0.1,
  interested: 0.25,
  meeting_booked: 0.5,
  meeting_completed: 0.65,
  proposal_sent: 0.8,
  won: 1,
  lost: 0,
};

export const STAGE_LABELS: Record<CrmDealStage, string> = {
  lead: 'Lead',
  interested: 'Interested',
  meeting_booked: 'Meeting Booked',
  meeting_completed: 'Meeting Done',
  proposal_sent: 'Proposal Sent',
  won: 'Won',
  lost: 'Lost',
};

/** Max deal value accepted: $10 billion, in cents. */
export const MAX_DEAL_VALUE_CENTS = 1_000_000_000_000;

export interface PipelineSummaryInput {
  stage: string;
  value_cents?: number | string | null;
}

export interface PipelineSummary {
  total_deals: number;
  open_deals: number;
  open_pipeline_cents: number;
  /** Open deals only, each counted at its stage's win chance. */
  weighted_forecast_cents: number;
  won_value_cents: number;
  won_deals: number;
  lost_deals: number;
  /** Won / (won + lost) as a percentage; null until a deal is closed. */
  win_rate: number | null;
  /** Open deals that have no value yet, so the pipeline total is understated. */
  open_deals_without_value: number;
}

export function summarizePipeline(deals: PipelineSummaryInput[]): PipelineSummary {
  let open = 0;
  let openCents = 0;
  let weighted = 0;
  let wonCents = 0;
  let won = 0;
  let lost = 0;
  let noValue = 0;
  for (const d of deals) {
    const cents = Math.max(0, Number(d.value_cents) || 0);
    if (OPEN_DEAL_STAGES.has(d.stage)) {
      open++;
      openCents += cents;
      weighted += Math.round(cents * (STAGE_WIN_PROBABILITY[d.stage as CrmDealStage] ?? 0));
      if (cents === 0) noValue++;
    } else if (d.stage === 'won') {
      won++;
      wonCents += cents;
    } else if (d.stage === 'lost') {
      lost++;
    }
  }
  const closed = won + lost;
  return {
    total_deals: deals.length,
    open_deals: open,
    open_pipeline_cents: openCents,
    weighted_forecast_cents: weighted,
    won_value_cents: wonCents,
    won_deals: won,
    lost_deals: lost,
    win_rate: closed > 0 ? Math.round((won / closed) * 100) : null,
    open_deals_without_value: noValue,
  };
}

/** Plain-language explanation of the weighted forecast, built from the same numbers. */
export function weightedForecastExplanation(): string {
  const parts = (['lead', 'interested', 'meeting_booked', 'meeting_completed', 'proposal_sent'] as CrmDealStage[])
    .map((s) => `${STAGE_LABELS[s]} ${Math.round(STAGE_WIN_PROBABILITY[s] * 100)}%`)
    .join(', ');
  return `What your open deals are likely worth. Each deal's value is multiplied by its chance of closing: ${parts}. Won and lost deals are not included.`;
}

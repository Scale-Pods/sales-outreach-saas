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

/** Default chance that a deal in this stage closes as won. A workspace can change the open stages. */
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

/** Stages whose win chance a workspace can change. Won is always 100% and Lost 0%. */
export const EDITABLE_WIN_STAGES = ['lead', 'interested', 'meeting_booked', 'meeting_completed', 'proposal_sent'] as const;
export type EditableWinStage = (typeof EDITABLE_WIN_STAGES)[number];

/** A workspace's own win chances, as whole percents (0 to 100) per open stage. */
export type WinChancePercents = Partial<Record<EditableWinStage, number>>;

export type WinChances = Record<CrmDealStage, number>;

/** The chances to use: the workspace's own where set, the defaults for the rest. */
export function resolveWinChances(custom?: WinChancePercents | null): WinChances {
  const out: WinChances = { ...STAGE_WIN_PROBABILITY };
  if (!custom || typeof custom !== 'object') return out;
  for (const stage of EDITABLE_WIN_STAGES) {
    const v = (custom as Record<string, unknown>)[stage];
    if (typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 100) out[stage] = v / 100;
  }
  return out;
}

/** Whole percents for every open stage, for the settings form. */
export function winChancePercents(chances: WinChances): Record<EditableWinStage, number> {
  const out = {} as Record<EditableWinStage, number>;
  for (const stage of EDITABLE_WIN_STAGES) out[stage] = Math.round(chances[stage] * 100);
  return out;
}

/**
 * Checks a win-chance form. Every open stage needs a whole number from 0 to 100; unknown
 * stages are refused. Returns the cleaned percents or a message for the person editing.
 */
export function validateWinChancePercents(
  input: unknown
): { ok: true; value: Record<EditableWinStage, number> } | { ok: false; error: string } {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { ok: false, error: 'Send a win chance for each stage.' };
  }
  const obj = input as Record<string, unknown>;
  for (const key of Object.keys(obj)) {
    if (!(EDITABLE_WIN_STAGES as readonly string[]).includes(key)) {
      return { ok: false, error: `${key} isn't a stage whose win chance can be changed.` };
    }
  }
  const value = {} as Record<EditableWinStage, number>;
  for (const stage of EDITABLE_WIN_STAGES) {
    const raw = obj[stage];
    const n = typeof raw === 'string' && raw.trim() !== '' ? Number(raw) : raw;
    if (typeof n !== 'number' || !Number.isInteger(n) || n < 0 || n > 100) {
      return { ok: false, error: `${STAGE_LABELS[stage]} needs a whole number from 0 to 100.` };
    }
    value[stage] = n;
  }
  return { ok: true, value };
}

/** True when the percents match the defaults, so nothing needs saving. */
export function isDefaultWinChances(p: Record<EditableWinStage, number>): boolean {
  return EDITABLE_WIN_STAGES.every((s) => p[s] === Math.round(STAGE_WIN_PROBABILITY[s] * 100));
}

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

export function summarizePipeline(deals: PipelineSummaryInput[], chances: WinChances = STAGE_WIN_PROBABILITY): PipelineSummary {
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
      weighted += Math.round(cents * (chances[d.stage as CrmDealStage] ?? 0));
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
export function weightedForecastExplanation(chances: WinChances = STAGE_WIN_PROBABILITY): string {
  const parts = EDITABLE_WIN_STAGES
    .map((s) => `${STAGE_LABELS[s]} ${Math.round(chances[s] * 100)}%`)
    .join(', ');
  return `What your open deals are likely worth. Each deal's value is multiplied by its chance of closing: ${parts}. Won and lost deals are not included.`;
}

export const EMAIL_GUIDE_STEP_IDS = [
  'connect-inbox',
  'dns-deliverability',
  'add-leads',
  'create-campaign',
  'launch-campaign',
  'unibox-ai',
] as const;

export type EmailGuideStepId = (typeof EMAIL_GUIDE_STEP_IDS)[number];

export const EMAIL_GUIDE_STATUSES = [
  'unseen',
  'active',
  'minimized',
  'completed',
  'skipped',
] as const;

export type EmailGuideStatus = (typeof EMAIL_GUIDE_STATUSES)[number];

export interface EmailGuideState {
  status: EmailGuideStatus;
  stepId: EmailGuideStepId;
  visitedStepIds: EmailGuideStepId[];
  updatedAt: string;
}

/** One thing the user does in a step. `target` lets the guide point at it on the page. */
export interface EmailGuideTask {
  text: string;
  /** data-guide attribute of the element to point at ("Show me"). */
  target?: string;
  /** Campaign editor sub-tab to open first (editor | leads | settings ...). */
  subTab?: string;
}

/**
 * A choice inside a step, e.g. "Gmail / Google Workspace" vs "Other provider".
 * The user picks one and only sees that path's tasks.
 */
export interface EmailGuidePath {
  id: string;
  label: string;
  hint: string;
  badge?: string;
  comingSoon?: boolean;
  tasks: EmailGuideTask[];
  links?: EmailGuideResourceLink[];
}

export interface EmailGuideResourceLink {
  label: string;
  href: string;
  external?: boolean;
}

export interface EmailSetupManualFlags {
  dnsVerified: boolean;
  uniboxReviewed: boolean;
}

export interface EmailSetupStatus {
  inboxes: {
    total: number;
    active: number;
    needsAttention: number;
    dnsHealthyCount: number;
  };
  trackingDomains: {
    total: number;
    verified: number;
  };
  leads: {
    total: number;
    inCampaigns: number;
  };
  campaigns: {
    total: number;
    withSteps: number;
    withInboxes: number;
    readyToLaunch: number;
    active: number;
  };
  messaging: {
    outboundSent: number;
    inboundReplies: number;
  };
  aiAgents: {
    configured: number;
  };
  manualFlags: EmailSetupManualFlags;
  checkedAt: string;
}

export function isValidGuideStepId(value: unknown): value is EmailGuideStepId {
  return (
    typeof value === 'string' &&
    (EMAIL_GUIDE_STEP_IDS as readonly string[]).includes(value)
  );
}

export function isValidGuideStatus(value: unknown): value is EmailGuideStatus {
  return (
    typeof value === 'string' &&
    (EMAIL_GUIDE_STATUSES as readonly string[]).includes(value)
  );
}

export function normalizeEmailGuideState(raw: unknown): EmailGuideState {
  const fallback: EmailGuideState = {
    status: 'unseen',
    stepId: 'connect-inbox',
    visitedStepIds: [],
    updatedAt: new Date(0).toISOString(),
  };

  if (!raw || typeof raw !== 'object') return fallback;
  const obj = raw as Record<string, unknown>;

  const status = isValidGuideStatus(obj.status) ? obj.status : 'unseen';
  const stepId = isValidGuideStepId(obj.stepId) ? obj.stepId : 'connect-inbox';
  const visitedStepIds = Array.isArray(obj.visitedStepIds)
    ? Array.from(new Set(obj.visitedStepIds.filter(isValidGuideStepId)))
    : [];
  const updatedAt =
    typeof obj.updatedAt === 'string' && !Number.isNaN(Date.parse(obj.updatedAt))
      ? obj.updatedAt
      : fallback.updatedAt;

  return { status, stepId, visitedStepIds, updatedAt };
}

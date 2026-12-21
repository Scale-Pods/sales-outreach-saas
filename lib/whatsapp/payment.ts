export const META_BILLING_HUB_URL = "https://business.facebook.com/latest/billing_hub/accounts";

/**
 * Builds a Meta Billing Hub URL scoped to the client's Business Portfolio and WABA when known.
 */
export function getMetaBillingHubUrl({
  businessId,
  wabaId,
}: {
  businessId?: string | null;
  wabaId?: string | null;
} = {}): string {
  const cleanBusinessId = businessId?.trim();
  const cleanWabaId = wabaId?.trim();
  if (!cleanBusinessId && !cleanWabaId) {
    return META_BILLING_HUB_URL;
  }

  const url = new URL(META_BILLING_HUB_URL);
  if (cleanBusinessId) {
    url.searchParams.set("business_id", cleanBusinessId);
  }
  if (cleanWabaId) {
    url.searchParams.set("asset_id", cleanWabaId);
  }
  return url.toString();
}

export interface WabaPaymentConfigurationItem {
  configuration_name?: string;
  provider_name?: string;
  provider_mid?: string;
  status?: string;
  created_timestamp?: number;
  updated_timestamp?: number;
  [key: string]: unknown;
}

export interface WabaPaymentStatus {
  waba_id: string;
  business_id?: string;
  waba_name?: string;
  account_review_status?: string;
  business_verification_status?: string;
  has_payment_method: boolean;
  verification_method?: "meta_activities" | "manual_confirm";
  billing_activity_event?: string;
  manually_confirmed_at?: string;
  primary_funding_id?: string;
  payment_configuration?: string | Record<string, unknown>;
  payment_configurations: WabaPaymentConfigurationItem[];
  checked_at: string;
  error?: string;
}

interface MetaGraphErrorPayload {
  error?: {
    message?: string;
    type?: string;
    code?: number;
  };
}

interface WabaFieldsResponse extends MetaGraphErrorPayload {
  id?: string;
  name?: string;
  account_review_status?: string;
  business_verification_status?: string;
  owner_business_info?: {
    id?: string;
    name?: string;
  };
}

interface WabaActivityItem {
  event?: string;
  object_type?: string;
  object_name?: string;
  timestamp?: string;
}

interface WabaActivitiesResponse extends MetaGraphErrorPayload {
  data?: WabaActivityItem[];
}

const BILLING_ACTIVE_EVENTS = new Set(["BILLING_ADDED", "BILLING_UPDATED"]);
const BILLING_DELETED_EVENT = "BILLING_DELETED";

function findLatestBillingEvent(activities?: WabaActivityItem[]): string | undefined {
  if (!Array.isArray(activities) || activities.length === 0) {
    return undefined;
  }

  for (const item of activities) {
    const event = typeof item?.event === "string" ? item.event.trim().toUpperCase() : "";
    if (BILLING_ACTIVE_EVENTS.has(event) || event === BILLING_DELETED_EVENT) {
      return event;
    }
  }

  return undefined;
}

/**
 * Fetches WABA status & billing activity from Meta Graph API using Tech-Provider-accessible endpoints:
 * 1) GET /{WABA_ID}?fields=id,name,account_review_status,business_verification_status
 * 2) GET /{WABA_ID}/activities (best-effort check for BILLING_ADDED / BILLING_UPDATED events)
 */
export async function fetchWabaPaymentStatus({
  wabaId,
  accessToken,
  graphVersion = process.env.META_GRAPH_VERSION || "v27.0",
}: {
  wabaId: string;
  accessToken: string;
  graphVersion?: string;
}): Promise<WabaPaymentStatus> {
  const checkedAt = new Date().toISOString();
  const headers = { Authorization: `Bearer ${accessToken}` };

  const fieldsUrl = `https://graph.facebook.com/${graphVersion}/${encodeURIComponent(
    wabaId,
  )}?fields=id,name,account_review_status,business_verification_status,owner_business_info`;
  const activitiesUrl = `https://graph.facebook.com/${graphVersion}/${encodeURIComponent(
    wabaId,
  )}/activities`;

  const [fieldsOutcome, activitiesOutcome] = await Promise.allSettled([
    fetch(fieldsUrl, { headers, cache: "no-store" }),
    fetch(activitiesUrl, { headers, cache: "no-store" }),
  ]);

  let fieldsPayload: WabaFieldsResponse | null = null;
  let activitiesPayload: WabaActivitiesResponse | null = null;
  let fieldsError: string | undefined;

  if (fieldsOutcome.status === "fulfilled") {
    const data = (await fieldsOutcome.value.json().catch(() => ({}))) as WabaFieldsResponse;
    if (fieldsOutcome.value.ok && !data.error) {
      fieldsPayload = data;
    } else {
      fieldsError = data.error?.message || `HTTP ${fieldsOutcome.value.status}`;
    }
  } else {
    fieldsError =
      fieldsOutcome.reason instanceof Error
        ? fieldsOutcome.reason.message
        : "Failed to query WABA status";
  }

  if (activitiesOutcome.status === "fulfilled") {
    const data = (await activitiesOutcome.value.json().catch(() => ({}))) as WabaActivitiesResponse;
    if (activitiesOutcome.value.ok && !data.error) {
      activitiesPayload = data;
    }
  }

  const billingEvent = findLatestBillingEvent(activitiesPayload?.data);
  const hasBillingActivity = Boolean(billingEvent && BILLING_ACTIVE_EVENTS.has(billingEvent));

  return {
    waba_id: fieldsPayload?.id || wabaId,
    business_id: fieldsPayload?.owner_business_info?.id || undefined,
    waba_name: fieldsPayload?.name || undefined,
    account_review_status: fieldsPayload?.account_review_status || undefined,
    business_verification_status: fieldsPayload?.business_verification_status || undefined,
    has_payment_method: hasBillingActivity,
    ...(hasBillingActivity ? { verification_method: "meta_activities" as const } : {}),
    ...(billingEvent ? { billing_activity_event: billingEvent } : {}),
    payment_configurations: [],
    checked_at: checkedAt,
    ...(fieldsPayload ? {} : { error: fieldsError || "Meta API request failed" }),
  };
}

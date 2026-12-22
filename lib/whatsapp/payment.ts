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

/**
 * WhatsApp Manager's overview for this account. Meta has no API that adds a payment method: the
 * business adds it there with "Add payment method" (Meta's Tech Provider onboarding guide, step 6).
 */
export function whatsAppManagerUrl({ businessId, wabaId }: { businessId?: string | null; wabaId?: string | null } = {}): string {
  const url = new URL("https://business.facebook.com/wa/manage/home/");
  if (businessId?.trim()) url.searchParams.set("business_id", businessId.trim());
  if (wabaId?.trim()) url.searchParams.set("waba_id", wabaId.trim());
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
  /** Billing Hub for this account, where Meta's "Add payment method" button is */
  billing_hub_url?: string;
  manager_url?: string;
  /** Billing Hub payment settings for this account */
  payment_settings_url?: string;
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

  // primary_funding_id is asked for on its own: if Meta refuses the field for this app, the main
  // fields still come back
  const fundingUrl = `https://graph.facebook.com/${graphVersion}/${encodeURIComponent(wabaId)}?fields=primary_funding_id`;
  const [fieldsOutcome, activitiesOutcome, fundingOutcome] = await Promise.allSettled([
    fetch(fieldsUrl, { headers, cache: "no-store" }),
    fetch(activitiesUrl, { headers, cache: "no-store" }),
    fetch(fundingUrl, { headers, cache: "no-store" }),
  ]);
  let fundingId: string | undefined;
  if (fundingOutcome.status === "fulfilled" && fundingOutcome.value.ok) {
    const data = (await fundingOutcome.value.json().catch(() => ({}))) as { primary_funding_id?: string };
    if (data.primary_funding_id) fundingId = String(data.primary_funding_id);
  }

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
  const businessId = fieldsPayload?.owner_business_info?.id || undefined;

  return {
    waba_id: fieldsPayload?.id || wabaId,
    business_id: fieldsPayload?.owner_business_info?.id || undefined,
    waba_name: fieldsPayload?.name || undefined,
    account_review_status: fieldsPayload?.account_review_status || undefined,
    business_verification_status: fieldsPayload?.business_verification_status || undefined,
    has_payment_method: hasBillingActivity || Boolean(fundingId),
    ...(hasBillingActivity || fundingId ? { verification_method: "meta_activities" as const } : {}),
    ...(fundingId ? { primary_funding_id: fundingId } : {}),
    // Billing Hub is where a payment method is added (the HR app's link); WhatsApp Manager for the rest
    billing_hub_url: getMetaBillingHubUrl({ businessId, wabaId }),
    payment_settings_url: getMetaBillingHubUrl({ businessId, wabaId }),
    manager_url: whatsAppManagerUrl({ businessId, wabaId }),
    ...(billingEvent ? { billing_activity_event: billingEvent } : {}),
    payment_configurations: [],
    checked_at: checkedAt,
    ...(fieldsPayload ? {} : { error: fieldsError || "Meta API request failed" }),
  };
}

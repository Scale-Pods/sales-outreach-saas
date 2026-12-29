/**
 * WhatsApp message templates on the customer's WABA: catalog, status sync, provisioning, custom templates.
 * Ported from the HR app (scalepods-hr-saas apps/web/src/lib/whatsapp-templates.ts) with a sales catalog;
 * only templates whose names start with `sales_` are treated as this app's.
 */
import { metaConfig, redactSecrets } from "./meta";

/** How long to wait for Meta before giving up. */
const META_WAIT_MS = 20_000;

/** Meta's paging links carry access_token in the query; the token is sent in the header instead. */
function stripTokenFromUrl(url: string | undefined): string | undefined {
  if (!url) return undefined;
  try {
    const u = new URL(url);
    if (u.hostname !== "graph.facebook.com") return undefined;
    u.searchParams.delete("access_token");
    return u.toString();
  } catch {
    return undefined;
  }
}

export type WhatsAppTemplateStatus =
  | "APPROVED"
  | "PENDING"
  | "REJECTED"
  | "PAUSED"
  | "DISABLED"
  | "MISSING"
  | "ERROR";

export interface WhatsAppTemplateDefinition {
  name: string;
  language: string;
  category: "UTILITY" | "MARKETING" | "AUTHENTICATION";
  bodyText: string;
  exampleValues: string[];
}

export interface WhatsAppTemplateStatusRecord {
  name: string;
  language: string;
  status: WhatsAppTemplateStatus;
  category?: string;
  meta_id?: string;
  rejected_reason?: string;
  error?: string;
  is_custom?: boolean;
  /** The template's body with {{1}}…{{n}} placeholders, for previews and parameter counts. */
  body_text?: string;
  /** Meta's own layout of the template (header, body, footer, buttons), when read from Meta. */
  components?: Array<Record<string, unknown>>;
  /** POSITIONAL or NAMED variables, template type and delivery time limit, when Meta returns them. */
  parameter_format?: string | null;
  sub_category?: string | null;
  message_send_ttl_seconds?: number | null;
  updated_at: string;
}

export interface WhatsAppTemplatesSummary {
  total: number;
  approved: number;
  pending: number;
  rejected: number;
  missing: number;
}


/** Every sales template starts with this, so templates of other ScalePods tools on the same WABA are left alone. */
export const SALES_TEMPLATE_PREFIX = "sales_";

/**
 * Canonical sales templates, created on the customer's WABA when they connect.
 * Body parameters: {{1}} lead first name, {{2}} sender company, {{3}} free text (date/time or link).
 */
export const SALES_WHATSAPP_TEMPLATES: readonly WhatsAppTemplateDefinition[] = [
  {
    name: "sales_intro_v1",
    language: "en",
    category: "MARKETING",
    bodyText:
      "Hi {{1}}, this is {{2}}. We help teams like yours book more meetings with less manual outreach. Would a short call this week be useful? Reply STOP to opt out.",
    exampleValues: ["Priya", "Northline Labs"],
  },
  {
    name: "sales_follow_up_v1",
    language: "en",
    category: "MARKETING",
    bodyText:
      "Hi {{1}}, just following up from {{2}}. Happy to share a short example of how this works for companies like yours. Interested? Reply STOP to opt out.",
    exampleValues: ["Priya", "Northline Labs"],
  },
  {
    name: "sales_meeting_reminder_v1",
    language: "en",
    category: "UTILITY",
    bodyText:
      "Hi {{1}}, a reminder that your call with {{2}} is scheduled for {{3}}. Reply here if you need to reschedule.",
    exampleValues: ["Priya", "Northline Labs", "Thu 4:00 PM IST"],
  },
];

/** Kept for code ported from the HR app. */
const SCALEPODS_WHATSAPP_TEMPLATES = SALES_WHATSAPP_TEMPLATES;

interface MetaTemplateApiItem {
  id?: string;
  name?: string;
  status?: string;
  language?: string;
  category?: string;
  rejected_reason?: string;
  components?: Array<Record<string, unknown>>;
  parameter_format?: string;
  sub_category?: string;
  message_send_ttl_seconds?: number | string;
}

function bodyOf(item: MetaTemplateApiItem | undefined): string | undefined {
  const body = item?.components?.find((c) => String(c?.type || "").toUpperCase() === "BODY");
  return typeof body?.text === "string" ? body.text : undefined;
}

function normalizeStatus(raw?: string): WhatsAppTemplateStatus {
  const s = String(raw || "")
    .toUpperCase()
    .trim();
  if (
    s === "APPROVED" ||
    s === "PENDING" ||
    s === "REJECTED" ||
    s === "PAUSED" ||
    s === "DISABLED"
  ) {
    return s;
  }
  if (s === "IN_APPEAL" || s === "PENDING_DELETION") return "PENDING";
  return "MISSING";
}


function defaultExampleValuesForTemplate(
  _name: string,
  varCount: number,
  fallbackExamples?: string[],
): string[] {
  if (varCount <= 0) return [];
  if (fallbackExamples && fallbackExamples.length >= varCount) {
    return fallbackExamples.slice(0, varCount);
  }
  return ["Priya", "Northline Labs", "Thu 4:00 PM IST", "https://scalepods.co"].slice(0, varCount);
}

async function getCanonicalWhatsAppTemplates(): Promise<WhatsAppTemplateDefinition[]> {
  return [...SALES_WHATSAPP_TEMPLATES];
}

export function summarizeWhatsAppTemplates(
  records: Record<string, WhatsAppTemplateStatusRecord> | undefined,
  catalog: readonly WhatsAppTemplateDefinition[] = SCALEPODS_WHATSAPP_TEMPLATES,
): WhatsAppTemplatesSummary {
  const total = catalog.length;
  let approved = 0;
  let pending = 0;
  let rejected = 0;
  let missing = 0;

  for (const def of catalog) {
    const rec = records?.[def.name];
    const status = rec?.status || "MISSING";
    if (status === "APPROVED") approved += 1;
    else if (status === "PENDING") pending += 1;
    else if (status === "REJECTED" || status === "DISABLED" || status === "PAUSED") rejected += 1;
    else missing += 1;
  }

  return { total, approved, pending, rejected, missing };
}

const BASE_FIELDS = "id,name,status,language,category,rejected_reason,components";
const EXTRA_FIELDS = "parameter_format,sub_category,message_send_ttl_seconds";

/** Every template on the account. The same name in two languages is two templates. */
async function fetchMetaTemplatesForWaba(
  wabaId: string,
  accessToken: string,
  graphVersion: string,
): Promise<MetaTemplateApiItem[]> {
  const items: MetaTemplateApiItem[] = [];
  const first = (fields: string) => `https://graph.facebook.com/${graphVersion}/${encodeURIComponent(wabaId)}/message_templates?fields=${fields}&limit=200`;
  let extra = true;
  let nextUrl: string | undefined = first(`${BASE_FIELDS},${EXTRA_FIELDS}`);

  for (let page = 0; page < 10 && nextUrl; page += 1) {
    const res = await fetch(nextUrl, {
      headers: { Authorization: `Bearer ${accessToken}` },
      cache: "no-store",
      signal: AbortSignal.timeout(META_WAIT_MS),
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      // an API version without one of the extra fields refuses the whole request: read without them
      if (extra && res.status === 400 && /nonexisting field|parameter_format|sub_category|message_send_ttl/i.test(errText)) {
        extra = false;
        nextUrl = first(BASE_FIELDS);
        page -= 1;
        continue;
      }
      throw new Error(`Meta message_templates GET failed (${res.status}): ${redactSecrets(errText).slice(0, 300)}`);
    }

    const json = (await res.json()) as {
      data?: MetaTemplateApiItem[];
      paging?: { next?: string };
    };
    for (const item of json.data || []) {
      if (item.name) items.push(item);
    }
    // Meta puts the access token in paging.next; drop it and keep sending it in the header only
    nextUrl = stripTokenFromUrl(json.paging?.next);
  }

  return items;
}

/** One stored record from Meta's copy of a template. */
function recordFromMeta(item: MetaTemplateApiItem, now: string, def?: WhatsAppTemplateDefinition, isCustom = false): WhatsAppTemplateStatusRecord {
  return {
    name: item.name!,
    body_text: bodyOf(item) ?? def?.bodyText,
    language: item.language || def?.language || "en",
    status: normalizeStatus(item.status),
    category: item.category || def?.category || "UTILITY",
    meta_id: item.id,
    rejected_reason: item.rejected_reason,
    is_custom: isCustom,
    ...(item.components ? { components: item.components } : {}),
    ...(item.parameter_format ? { parameter_format: item.parameter_format } : {}),
    ...(item.sub_category ? { sub_category: item.sub_category } : {}),
    ...(item.message_send_ttl_seconds !== undefined ? { message_send_ttl_seconds: Number(item.message_send_ttl_seconds) } : {}),
    updated_at: now,
  };
}

/** The version of a default template this app means: its own language if the account has it. */
const defaultVariant = (items: MetaTemplateApiItem[], def: WhatsAppTemplateDefinition) => {
  const named = items.filter((i) => i.name === def.name);
  return named.find((i) => i.language === def.language) ?? named[0];
};

/** Adds every other template and language of ours, keyed by name and language so none hides another. */
function addOtherTemplates(records: Record<string, WhatsAppTemplateStatusRecord>, items: MetaTemplateApiItem[], catalog: readonly WhatsAppTemplateDefinition[], now: string) {
  const used = new Set(Object.values(records).map((r) => `${r.name}|${r.language}`));
  for (const item of items) {
    const name = item.name!;
    if (!name.startsWith(SALES_TEMPLATE_PREFIX)) continue;
    const key = `${name}|${item.language || "en"}`;
    if (used.has(key)) continue;
    used.add(key);
    records[key] = recordFromMeta(item, now, undefined, !catalog.some((d) => d.name === name));
  }
}

async function fetchSingleMetaTemplateByName(
  wabaId: string,
  templateName: string,
  accessToken: string,
  graphVersion: string,
): Promise<MetaTemplateApiItem | null> {
  try {
    const url = `https://graph.facebook.com/${graphVersion}/${encodeURIComponent(wabaId)}/message_templates?name=${encodeURIComponent(templateName)}&fields=id,name,status,language,category,rejected_reason`;
    const res = await fetch(url, {
      headers: { Authorization: `Bearer ${accessToken}` },
      cache: "no-store",
      signal: AbortSignal.timeout(META_WAIT_MS),
    });
    if (!res.ok) return null;
    const json = (await res.json()) as { data?: MetaTemplateApiItem[] };
    return json.data?.find((item) => item.name === templateName) || json.data?.[0] || null;
  } catch {
    return null;
  }
}

/**
 * Optionally loads approved template components from ScalePods' fallback WABA so
 * customized wording is mirrored verbatim when META_FALLBACK_WABA_ID + META_SYSTEM_USER_TOKEN are set.
 */
async function fetchFallbackTemplateOverrides(
  graphVersion: string,
): Promise<MetaTemplateApiItem[]> {
  const fallbackWabaId = process.env.META_FALLBACK_WABA_ID;
  const systemToken = process.env.META_SYSTEM_USER_TOKEN;
  if (!fallbackWabaId || !systemToken) return [];

  try {
    return await fetchMetaTemplatesForWaba(fallbackWabaId, systemToken, graphVersion);
  } catch (err) {
    console.warn("[whatsapp-templates] Unable to load fallback WABA templates:", redactSecrets(err instanceof Error ? err.message : err));
    return [];
  }
}

function buildCreatePayload(
  def: WhatsAppTemplateDefinition,
  override?: MetaTemplateApiItem,
): Record<string, unknown> {
  if (override?.components && override.components.length > 0 && override.status === "APPROVED") {
    return {
      name: def.name,
      body_text: def.bodyText,
      language: override.language || def.language,
      category: override.category || def.category,
      components: override.components,
    };
  }

  const varCount = extractTemplateVariableCount(def.bodyText);
  const bodyComponent: Record<string, unknown> = {
    type: "BODY",
    text: def.bodyText,
  };
  if (varCount > 0) {
    bodyComponent.example = {
      body_text: [def.exampleValues.slice(0, varCount)],
    };
  }

  return {
    name: def.name,
      body_text: def.bodyText,
    language: def.language,
    category: def.category,
    components: [bodyComponent],
  };
}

/**
 * Fetches live template statuses for a connected WABA without creating any templates.
 */
export async function fetchWabaTemplateStatuses({
  wabaId,
  accessToken,
  graphVersion = metaConfig().graphVersion,
}: {
  wabaId: string;
  accessToken: string;
  graphVersion?: string;
}): Promise<{
  templates: Record<string, WhatsAppTemplateStatusRecord>;
  summary: WhatsAppTemplatesSummary;
  synced_at: string;
}> {
  const [existing, catalog] = await Promise.all([
    fetchMetaTemplatesForWaba(wabaId, accessToken, graphVersion),
    getCanonicalWhatsAppTemplates(),
  ]);
  const now = new Date().toISOString();
  const templates: Record<string, WhatsAppTemplateStatusRecord> = {};

  for (const def of catalog) {
    const item = defaultVariant(existing, def);
    templates[def.name] = item
      ? recordFromMeta(item, now, def)
      : { name: def.name, body_text: def.bodyText, language: def.language, status: "MISSING", category: def.category, is_custom: false, updated_at: now };
  }
  addOtherTemplates(templates, existing, catalog, now);

  return {
    templates,
    summary: summarizeWhatsAppTemplates(templates, catalog),
    synced_at: now,
  };
}

async function postTemplateWithRetry(
  url: string,
  accessToken: string,
  payload: Record<string, unknown>,
): Promise<Response> {
  let lastRes: Response | null = null;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const res = await fetch(url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(META_WAIT_MS),
    });
    lastRes = res;
    if (res.ok || (res.status !== 429 && res.status < 500)) {
      return res;
    }
    await new Promise((resolve) => setTimeout(resolve, 400));
  }
  return lastRes as Response;
}

/**
 * Provisions any missing ScalePods WhatsApp templates on the customer's WABA
 * and returns the updated per-template status map.
 */
export async function provisionWhatsAppTemplates({
  wabaId,
  accessToken,
  graphVersion = metaConfig().graphVersion,
}: {
  wabaId: string;
  accessToken: string;
  graphVersion?: string;
}): Promise<{
  templates: Record<string, WhatsAppTemplateStatusRecord>;
  summary: WhatsAppTemplatesSummary;
  created_count: number;
  synced_at: string;
}> {
  const [existing, fallbackOverrides, catalog] = await Promise.all([
    fetchMetaTemplatesForWaba(wabaId, accessToken, graphVersion),
    fetchFallbackTemplateOverrides(graphVersion),
    getCanonicalWhatsAppTemplates(),
  ]);

  const now = new Date().toISOString();
  const templates: Record<string, WhatsAppTemplateStatusRecord> = {};
  let createdCount = 0;

  for (const def of catalog) {
    const current = defaultVariant(existing, def);
    if (current) {
      templates[def.name] = recordFromMeta(current, now, def);
      continue;
    }

    const payload = buildCreatePayload(def, defaultVariant(fallbackOverrides, def));
    try {
      const createRes = await postTemplateWithRetry(
        `https://graph.facebook.com/${graphVersion}/${encodeURIComponent(wabaId)}/message_templates`,
        accessToken,
        payload,
      );

      if (createRes.ok) {
        const created = (await createRes.json()) as { id?: string; status?: string };
        createdCount += 1;
        templates[def.name] = {
          name: def.name,
      body_text: def.bodyText,
          language: def.language,
          status: normalizeStatus(created.status || "PENDING"),
          category: def.category,
          meta_id: created.id,
          is_custom: false,
          updated_at: now,
        };
      } else {
        const errBody = await createRes.text().catch(() => "");
        if (errBody.includes("2388024") || errBody.includes("already exists")) {
          const existingItem = await fetchSingleMetaTemplateByName(
            wabaId,
            def.name,
            accessToken,
            graphVersion,
          );
          templates[def.name] = {
            name: def.name,
      body_text: def.bodyText,
            language: existingItem?.language || def.language,
            status: existingItem ? normalizeStatus(existingItem.status) : "PENDING",
            category: existingItem?.category || def.category,
            meta_id: existingItem?.id,
            rejected_reason: existingItem?.rejected_reason,
            is_custom: false,
            updated_at: now,
          };
          continue;
        }
        templates[def.name] = {
          name: def.name,
      body_text: def.bodyText,
          language: def.language,
          status: "ERROR",
          category: def.category,
          is_custom: false,
          error: `Meta (${createRes.status}): ${redactSecrets(errBody).slice(0, 240)}`,
          updated_at: now,
        };
      }
    } catch (err) {
      templates[def.name] = {
        name: def.name,
      body_text: def.bodyText,
        language: def.language,
        status: "ERROR",
        category: def.category,
        is_custom: false,
        error: err instanceof Error ? redactSecrets(err.message) : "Failed to create template",
        updated_at: now,
      };
    }
  }

  addOtherTemplates(templates, existing, catalog, now);

  return {
    templates,
    summary: summarizeWhatsAppTemplates(templates, catalog),
    created_count: createdCount,
    synced_at: now,
  };
}

export interface CreateCustomTemplateInput {
  name: string;
  language?: string;
  category?: "UTILITY" | "MARKETING" | "AUTHENTICATION";
  bodyText: string;
  exampleValues?: string[];
}

export function extractTemplateVariableCount(bodyText: string): number {
  const matches = bodyText.match(/\{\{(\d+)\}\}/g) || [];
  let max = 0;
  for (const m of matches) {
    const n = Number(m.replace(/\D/g, ""));
    if (n > max) max = n;
  }
  return max;
}

export function validateCustomTemplateInput(input: CreateCustomTemplateInput): string | null {
  const name = input.name.trim();
  if (!/^[a-z0-9_]{1,512}$/.test(name)) {
    return "Template name must contain only lowercase letters, numbers, and underscores.";
  }

  const body = input.bodyText.trim();
  if (!body) {
    return "Template body text is required.";
  }
  if (/^\{\{\d+\}\}/.test(body) || /\{\{\d+\}\}$/.test(body)) {
    return "Meta does not allow templates to start or end with a {{variable}}. Add text before/after variables.";
  }

  const varCount = extractTemplateVariableCount(body);
  if (varCount > 0) {
    const examples = input.exampleValues || [];
    for (let i = 0; i < varCount; i += 1) {
      if (!String(examples[i] || "").trim()) {
        return `Sample value is required for variable {{${i + 1}}}.`;
      }
    }
  }

  return null;
}

/**
 * Submits a recruiter-created custom WhatsApp template to Meta for approval.
 */
export async function createCustomWhatsAppTemplate({
  wabaId,
  accessToken,
  input,
  graphVersion = metaConfig().graphVersion,
}: {
  wabaId: string;
  accessToken: string;
  input: CreateCustomTemplateInput;
  graphVersion?: string;
}): Promise<WhatsAppTemplateStatusRecord> {
  const validationError = validateCustomTemplateInput(input);
  if (validationError) {
    throw new Error(validationError);
  }

  const name = input.name.trim();
  const language = (input.language || "en").trim();
  const category = input.category || "UTILITY";
  const body = input.bodyText.trim();
  const varCount = extractTemplateVariableCount(body);

  const bodyComponent: Record<string, unknown> = {
    type: "BODY",
    text: body,
  };
  if (varCount > 0) {
    bodyComponent.example = {
      body_text: [(input.exampleValues || []).slice(0, varCount).map((v) => v.trim())],
    };
  }

  const res = await postTemplateWithRetry(
    `https://graph.facebook.com/${graphVersion}/${encodeURIComponent(wabaId)}/message_templates`,
    accessToken,
    {
      name,
      language,
      category,
      components: [bodyComponent],
    },
  );

  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    throw new Error(`Meta (${res.status}): ${redactSecrets(errText).slice(0, 300)}`);
  }

  const created = (await res.json()) as { id?: string; status?: string };
  return {
    name,
    language,
    status: normalizeStatus(created.status || "PENDING"),
    category,
    meta_id: created.id,
    is_custom: true,
    updated_at: new Date().toISOString(),
  };
}

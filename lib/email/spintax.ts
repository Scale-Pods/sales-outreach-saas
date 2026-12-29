/**
 * Spintax Parser, Official Variable Registry & Template Renderer for ScalePods
 * Handles {{RANDOM | opt1 | opt2 | opt3}}, {opt1|opt2|opt3} syntax,
 * canonical variable alias normalization, and {{field | "fallback"}} substitutions.
 */

export const OFFICIAL_LEAD_VARIABLES = [
  'first_name',
  'last_name',
  'company',
  'job_title',
  'phone',
  'website',
  'email',
] as const;

export const OFFICIAL_SENDER_VARIABLES = [
  'sender_name',
  'sender_first_name',
  'signature',
  'physical_address',
] as const;

export const ALL_OFFICIAL_VARIABLES = [
  ...OFFICIAL_LEAD_VARIABLES,
  ...OFFICIAL_SENDER_VARIABLES,
] as const;

const VARIABLE_ALIAS_MAP: Record<string, string> = {
  // Lead first_name aliases
  first_name: 'first_name',
  firstname: 'first_name',
  fname: 'first_name',
  name: 'first_name',
  full_name: 'first_name',
  lead_name: 'first_name',
  lead_first_name: 'first_name',
  prospect_name: 'first_name',
  prospect_first_name: 'first_name',
  contact_name: 'first_name',
  contact_first_name: 'first_name',
  recipient_name: 'first_name',
  recipient_first_name: 'first_name',
  // Lead last_name aliases
  last_name: 'last_name',
  lastname: 'last_name',
  lname: 'last_name',
  surname: 'last_name',
  lead_last_name: 'last_name',
  prospect_last_name: 'last_name',
  // Lead company aliases
  company: 'company',
  company_name: 'company',
  companyname: 'company',
  org: 'company',
  organization: 'company',
  organisation: 'company',
  account_name: 'company',
  business_name: 'company',
  prospect_company: 'company',
  // Lead job_title aliases
  job_title: 'job_title',
  jobtitle: 'job_title',
  title: 'job_title',
  role: 'job_title',
  position: 'job_title',
  designation: 'job_title',
  // Lead phone aliases
  phone: 'phone',
  phone_number: 'phone',
  phonenumber: 'phone',
  mobile: 'phone',
  telephone: 'phone',
  tel: 'phone',
  // Lead website aliases
  website: 'website',
  company_website: 'website',
  url: 'website',
  domain: 'website',
  site: 'website',
  company_domain: 'website',
  // Lead email aliases
  email: 'email',
  email_address: 'email',
  lead_email: 'email',
  prospect_email: 'email',
  // Sender aliases
  sender_name: 'sender_name',
  sendername: 'sender_name',
  your_name: 'sender_name',
  my_name: 'sender_name',
  from_name: 'sender_name',
  sender: 'sender_name',
  rep_name: 'sender_name',
  sender_first_name: 'sender_first_name',
  senderfirstname: 'sender_first_name',
  your_first_name: 'sender_first_name',
  my_first_name: 'sender_first_name',
  // Signature & compliance aliases
  signature: 'signature',
  your_signature: 'signature',
  my_signature: 'signature',
  sender_signature: 'signature',
  email_signature: 'signature',
  sign_off: 'signature',
  signoff: 'signature',
  physical_address: 'physical_address',
  mailing_address: 'physical_address',
  company_address: 'physical_address',
};

const BRACKET_PLACEHOLDER_MAP: Record<string, string> = {
  'first name': '{{first_name}}',
  'firstname': '{{first_name}}',
  'name': '{{first_name}}',
  'last name': '{{last_name}}',
  'lastname': '{{last_name}}',
  'company': '{{company}}',
  'company name': '{{company}}',
  'job title': '{{job_title}}',
  'role': '{{job_title}}',
  'your name': '{{sender_name}}',
  'sender name': '{{sender_name}}',
  'my name': '{{sender_name}}',
  'your first name': '{{sender_first_name}}',
  'sender first name': '{{sender_first_name}}',
  'your signature': '{{signature}}',
  'signature': '{{signature}}',
  'email signature': '{{signature}}',
};

/**
 * Normalizes an individual variable token key (without braces) to its canonical ScalePods name.
 */
export function normalizeVariableKey(rawKey: string, preserveCustomVars: string[] = []): string {
  const cleaned = String(rawKey || '').trim();
  if (!cleaned) return '';

  // Keep explicit custom variables unchanged (e.g. custom_variables.icebreaker or icebreaker)
  const customLower = new Set(preserveCustomVars.map((c) => c.toLowerCase()));
  if (customLower.has(cleaned.toLowerCase())) {
    return cleaned;
  }

  const normalizedSlug = cleaned
    .replace(/^(custom_variables|custom_fields)\./i, '')
    .replace(/([a-z])([A-Z])/g, '$1_$2')
    .toLowerCase()
    .replace(/[\s-]+/g, '_')
    .replace(/^_+|_+$/g, '');

  if (VARIABLE_ALIAS_MAP[normalizedSlug]) {
    return VARIABLE_ALIAS_MAP[normalizedSlug];
  }

  // Fallback check without prefix stripping if direct slug matches
  const directSlug = cleaned
    .replace(/([a-z])([A-Z])/g, '$1_$2')
    .toLowerCase()
    .replace(/[\s-]+/g, '_');

  return VARIABLE_ALIAS_MAP[directSlug] || cleaned;
}

/**
 * Normalizes template text so common aliases (e.g. {{name}}, {{company_name}}, {{title}},
 * {{Your_Signature}}, [First Name]) become canonical ScalePods variables without mangling
 * {{RANDOM | ...}}, {opt1|opt2} Spintax, or valid {{custom_var}} tokens.
 */
export function normalizeTemplateVariables(
  template: string,
  preserveCustomVars: string[] = []
): string {
  if (!template) return '';

  // 1. Convert known bracketed LLM placeholders like [First Name], [Your Signature] -> {{...}}
  let result = template.replace(/\[([^\[\]\n]{2,32})\]/g, (full, inner: string) => {
    const key = inner.trim().toLowerCase().replace(/[_-]+/g, ' ').replace(/\s+/g, ' ');
    return BRACKET_PLACEHOLDER_MAP[key] || full;
  });

  // 2. Normalize {{token}} and {{token | "fallback"}} expressions (excluding {{RANDOM | ...}})
  result = result.replace(/\{\{(?!\s*RANDOM\s*\|)([^{}]+)\}\}/gi, (_, innerExpr: string) => {
    const pipeIdx = innerExpr.indexOf('|');
    if (pipeIdx === -1) {
      const canonical = normalizeVariableKey(innerExpr, preserveCustomVars);
      return `{{${canonical || innerExpr.trim()}}}`;
    }

    const rawKey = innerExpr.slice(0, pipeIdx);
    let rawFallback = innerExpr.slice(pipeIdx + 1).trim();
    if (rawFallback.startsWith('|')) {
      rawFallback = rawFallback.slice(1).trim();
    }
    const canonical = normalizeVariableKey(rawKey, preserveCustomVars);
    return `{{${canonical || rawKey.trim()} | ${rawFallback}}}`;
  });

  // 3. Collapse duplicate adjacent {{signature}} tokens (e.g. from AI emitting both {{Your_Signature}} and {{signature}})
  result = result.replace(/\{\{signature\}\}(?:\s*\{\{signature\}\})+/gi, '{{signature}}');

  return result;
}

/**
 * Extracts variable names referenced via {{...}} (excluding {{RANDOM | ...}}).
 */
export function extractTemplateVariables(template: string): string[] {
  if (!template) return [];
  const vars = new Set<string>();
  const regex = /\{\{(?!\s*RANDOM\s*\|)([^{}]+)\}\}/gi;
  let match: RegExpExecArray | null = null;
  while ((match = regex.exec(template)) !== null) {
    const inner = match[1];
    const pipeIdx = inner.indexOf('|');
    const key = (pipeIdx === -1 ? inner : inner.slice(0, pipeIdx)).trim();
    if (key) vars.add(key);
  }
  return Array.from(vars);
}

/**
 * Returns any {{variable}} names in the template that are neither official ScalePods
 * fields nor in the provided allowedCustomVars list (and not a known normalizable alias).
 */
export function findUnrecognizedVariables(
  template: string,
  allowedCustomVars: string[] = []
): string[] {
  const vars = extractTemplateVariables(template);
  const officialSet = new Set<string>(ALL_OFFICIAL_VARIABLES as readonly string[]);
  const customLower = new Set(allowedCustomVars.map((c) => c.toLowerCase()));
  const unknown: string[] = [];

  for (const raw of vars) {
    const clean = raw.replace(/^(custom_variables|custom_fields)\./i, '').trim();
    const canonical = normalizeVariableKey(clean, allowedCustomVars);
    if (
      !officialSet.has(canonical) &&
      !customLower.has(clean.toLowerCase()) &&
      !customLower.has(canonical.toLowerCase())
    ) {
      unknown.push(raw);
    }
  }
  return unknown;
}

export function parseSpintax(text: string, random: () => number = Math.random): string {
  if (!text) return '';
  let result = text;
  let hasMatch = true;
  let iterations = 0;
  const maxIterations = 20;

  while (hasMatch && iterations < maxIterations) {
    iterations++;
    hasMatch = false;

    // Pattern 1: {{RANDOM | opt1 | opt2 | opt3}}
    result = result.replace(/\{\{\s*RANDOM\s*\|([^{}]+?)\}\}/gi, (_, optionsStr) => {
      hasMatch = true;
      const options = optionsStr.split('|').map((o: string) => o.trim());
      const chosen = options[Math.floor(random() * options.length)];
      return chosen !== undefined ? chosen : '';
    });

    // Pattern 2: {opt1|opt2|opt3} (standard single-brace spintax, ignoring any {{...}} already resolved before this)
    result = result.replace(/\{([^{}|]+\|[^{}]+)\}/g, (_, optionsStr) => {
      hasMatch = true;
      const options = optionsStr.split('|').map((o: string) => o.trim());
      const chosen = options[Math.floor(random() * options.length)];
      return chosen !== undefined ? chosen : '';
    });
  }

  return result;
}

function resolveFieldValue(
  lead: Record<string, any>,
  rawKey: string,
  sender?: {
    display_name?: string | null;
    sender_first_name?: string | null;
    sender_last_name?: string | null;
    signature_html?: string | null;
    physical_address?: string | null;
    email?: string | null;
  }
): string {
  const key = rawKey.trim();

  // Prefer exact custom_variables / custom_fields match before canonical alias normalization
  if (key.startsWith('custom_variables.')) {
    const fieldKey = key.replace('custom_variables.', '');
    const val = lead?.custom_variables?.[fieldKey];
    if (val !== null && val !== undefined && String(val).trim() !== '') {
      return String(val).trim();
    }
  }
  if (key.startsWith('custom_fields.')) {
    const fieldKey = key.replace('custom_fields.', '');
    const val = lead?.custom_fields?.[fieldKey] ?? lead?.custom_variables?.[fieldKey];
    if (val !== null && val !== undefined && String(val).trim() !== '') {
      return String(val).trim();
    }
  }
  if (lead?.custom_variables && lead.custom_variables[key] !== undefined && lead.custom_variables[key] !== null) {
    return String(lead.custom_variables[key]).trim();
  }
  if (lead?.custom_fields && lead.custom_fields[key] !== undefined && lead.custom_fields[key] !== null) {
    return String(lead.custom_fields[key]).trim();
  }

  const canonicalKey = normalizeVariableKey(key);

  if (sender) {
    if (canonicalKey === 'signature') {
      const explicitSig = sender.signature_html ? String(sender.signature_html).trim() : '';
      if (explicitSig) return explicitSig;
      const fallbackName = [sender.sender_first_name, sender.sender_last_name]
        .filter(Boolean)
        .join(' ')
        .trim();
      return fallbackName || (sender.display_name ? String(sender.display_name).trim() : '');
    }
    if (canonicalKey === 'physical_address') {
      return sender.physical_address ? String(sender.physical_address).trim() : '';
    }
    if (canonicalKey === 'sender_name') {
      const full = [sender.sender_first_name, sender.sender_last_name].filter(Boolean).join(' ').trim();
      return full || (sender.display_name ? String(sender.display_name).trim() : '');
    }
    if (canonicalKey === 'sender_first_name') {
      if (sender.sender_first_name) return String(sender.sender_first_name).trim();
      const disp = sender.display_name ? String(sender.display_name).trim() : '';
      return disp ? disp.split(/\s+/)[0] : '';
    }
    if (key === 'sender_email' || canonicalKey === 'sender_email') {
      return sender.email ? String(sender.email).trim() : '';
    }
  }

  const directFields = ['first_name', 'last_name', 'company', 'email', 'job_title', 'website', 'phone'];

  if (directFields.includes(canonicalKey)) {
    const val = lead?.[canonicalKey];
    if (val !== null && val !== undefined && String(val).trim() !== '') {
      return String(val).trim();
    }
  }

  if (lead && lead[key] !== undefined && lead[key] !== null) {
    return String(lead[key]).trim();
  }

  return '';
}

/**
 * Renders both variables (including {{first_name | "there"}}, {{custom_var}}, {{signature}},
 * {{sender_name}}, {{sender_first_name}}) and Spintax ({Hi|Hey|Hello} / {{RANDOM | a | b}}),
 * stripping any stray tokens.
 */
export function renderEmailTemplate(
  template: string,
  lead: Record<string, any> = {},
  sender?: {
    display_name?: string | null;
    sender_first_name?: string | null;
    sender_last_name?: string | null;
    signature_html?: string | null;
    physical_address?: string | null;
    email?: string | null;
  },
  random: () => number = Math.random
): string {
  if (!template) return '';

  // Step 1: Substitute all {{field}} and {{field | "fallback"}} variables BEFORE single-brace Spintax
  // so `|` inside {{first_name | "there"}} never collides with `{opt1|opt2}` spintax matching.
  const variablesResolved = template.replace(
    /\{\{(?!\s*RANDOM\s*\|)([^{}]+)\}\}/gi,
    (match, innerExpr: string, offset: number, fullStr: string) => {
      const pipeIdx = innerExpr.indexOf('|');
      let rawKey = innerExpr.trim();
      let fallback = '';

      if (pipeIdx !== -1) {
        rawKey = innerExpr.slice(0, pipeIdx).trim();
        let rawFallback = innerExpr.slice(pipeIdx + 1).trim();
        // Handle accidental `||` fallback syntax too
        if (rawFallback.startsWith('|')) {
          rawFallback = rawFallback.slice(1).trim();
        }
        fallback = rawFallback.replace(/^["'](.*)["']$/, '$1').trim();
      }

      let resolved = resolveFieldValue(lead, rawKey, sender);
      if (resolved && normalizeVariableKey(rawKey) === 'signature') {
        const beforeText = fullStr.slice(Math.max(0, offset - 80), offset);
        const signoffMatch = beforeText.match(/(?:^|\n)\s*(Best|Regards|Warm regards|Thanks|Thank you|Sincerely|Cheers)[,!]?\s*$/i);
        if (signoffMatch) {
          const signoffWord = signoffMatch[1].replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
          const dupPrefixRe = new RegExp(`^\\s*${signoffWord}[,!]?\\s*(?:<br\\s*\\/?>|\\r?\\n)+`, 'i');
          resolved = resolved.replace(dupPrefixRe, '').trim();
        }
      }
      return resolved !== '' ? resolved : fallback;
    }
  );

  // Step 2: Resolve Spintax ({{RANDOM | ...}} and {a|b|c})
  const spintaxResolved = parseSpintax(variablesResolved, random);

  // Step 3: Clean up any stray unresolved tokens
  return spintaxResolved.replace(/\{\{[^{}]*\}\}/g, '');
}

/**
 * Preview Renderer: Resolves variables + fallbacks + sender signature + Spintax
 */
export function renderTemplatePreview(
  template: string,
  sampleLead: {
    first_name?: string;
    last_name?: string;
    company?: string;
    email?: string;
    [key: string]: any;
  } = {
    first_name: 'Alex',
    last_name: 'Rider',
    company: 'Acme Global',
    email: 'alex@acmeglobal.com',
  },
  sender?: {
    display_name?: string | null;
    sender_first_name?: string | null;
    sender_last_name?: string | null;
    signature_html?: string | null;
    physical_address?: string | null;
    email?: string | null;
  }
): string {
  return renderEmailTemplate(template, sampleLead, sender);
}

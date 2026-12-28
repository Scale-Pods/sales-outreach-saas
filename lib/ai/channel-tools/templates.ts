/** The WhatsApp templates a campaign can use, and whether a draft's steps fit them. */
import { db, eq } from '@/lib/supabase/admin';
import { SALES_TEMPLATE_PREFIX } from '@/lib/whatsapp/templates';

export type Template = { name: string; language: string; status: string; category: string | null; body_text: string | null };
export type TemplateStep = { template: string; language?: string; params?: string[] };

export async function salesTemplates(workspaceId: string): Promise<Template[]> {
  const rows = await db.get<Template[]>(`whatsapp_templates?workspace_id=${eq(workspaceId)}&select=name,language,status,category,body_text&order=name.asc`);
  return rows.filter((t) => t.name.startsWith(SALES_TEMPLATE_PREFIX));
}

/** The blanks in a template's text, in order: {{1}}, {{2}} or {{first_name}}. */
export function blanksOf(body: string | null | undefined): string[] {
  return [...new Set([...String(body ?? '').matchAll(/\{\{\s*([A-Za-z0-9_]+)\s*\}\}/g)].map((m) => m[1]))];
}

export function fillBlanks(body: string, params: string[]): string {
  const blanks = blanksOf(body);
  return body.replace(/\{\{\s*([A-Za-z0-9_]+)\s*\}\}/g, (whole, key) => params[blanks.indexOf(key)] || whole);
}

export type FittedStep = { template: string; language: string; params: string[]; preview: string; status: string };

/** Each step matched to a template on the number, with a value for every blank. */
export function fitSteps(templates: Template[], steps: TemplateStep[]): { steps: FittedStep[]; warnings: string[] } | { error: string } {
  const out: FittedStep[] = [];
  const warnings: string[] = [];
  for (const step of steps) {
    const named = templates.filter((t) => t.name === step.template);
    const t = step.language ? named.find((x) => (x.language || 'en') === step.language) : (named.find((x) => x.status === 'APPROVED') ?? named[0]);
    if (!t) {
      const have = [...new Set(templates.filter((x) => x.status === 'APPROVED').map((x) => x.name))].slice(0, 15);
      return {
        error: `There is no template "${step.template}" on your WhatsApp number. ${have.length ? `Approved ones: ${have.join(', ')}.` : 'None is approved yet.'} A new message has to be submitted to Meta first, in WhatsApp settings, Templates.`,
      };
    }
    const blanks = blanksOf(t.body_text);
    const params = (step.params ?? []).map(String);
    if (params.length < blanks.length || params.slice(0, blanks.length).some((p) => !p.trim())) {
      return { error: `Template "${t.name}" has ${blanks.length} blank(s) to fill (${blanks.map((b) => `{{${b}}}`).join(', ')}). Ask what goes in each, for example {{first_name}} or {{company}}, or fixed words.` };
    }
    const used = params.slice(0, blanks.length);
    if (t.status !== 'APPROVED') warnings.push(`${t.name} is not approved by Meta yet (${t.status.toLowerCase()}). The campaign can't start until it is.`);
    out.push({ template: t.name, language: t.language || 'en', params: used, preview: fillBlanks(t.body_text ?? '', used), status: t.status });
  }
  return { steps: out, warnings: [...new Set(warnings)] };
}

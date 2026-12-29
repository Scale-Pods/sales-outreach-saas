/** Server only: the wording of the templates some logged messages used (see readableBody in ./chat). */
import { db, eq } from "@/lib/supabase/admin";
import { templateName } from "./chat";

export async function templateTexts(workspaceId: string, bodies: (string | null)[]): Promise<Map<string, string>> {
    const names = [...new Set(bodies.map(templateName).filter((n): n is string => Boolean(n)))];
    if (!names.length) return new Map();
    const rows = await db
        .get<{ name: string; body_text: string | null }[]>(`whatsapp_templates?workspace_id=${eq(workspaceId)}&name=in.(${names.map((n) => `"${encodeURIComponent(n)}"`).join(",")})&select=name,body_text`)
        .catch(() => []);
    return new Map(rows.filter((r) => r.body_text).map((r) => [r.name, r.body_text!]));
}

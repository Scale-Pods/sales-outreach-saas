import { HttpError, handle, requireWorkspace } from "@/lib/platform/api";
import { buildLeadsTemplate } from "@/lib/voice/campaigns/xlsx";

export const runtime = "nodejs";

/** POST { columns: string[], sample?: string[], name?: string } → the campaign's leads template (.xlsx). */
export const POST = handle(async (req) => {
    await requireWorkspace();
    const b = (await req.json().catch(() => ({}))) as { columns?: unknown; sample?: unknown; name?: unknown };
    const columns = (Array.isArray(b.columns) ? b.columns : [])
        .map((c) => String(c).trim().slice(0, 60))
        .filter((c) => /^[a-zA-Z_][\w]*$/.test(c))
        .slice(0, 60);
    if (!columns.includes("phone")) throw new HttpError(400, "The template needs a phone column.");
    const sample = (Array.isArray(b.sample) ? b.sample : []).map((v) => String(v ?? "").slice(0, 200)).slice(0, columns.length);
    const file = await buildLeadsTemplate(columns, sample);
    const name = `leads-template${b.name ? `-${String(b.name).replace(/\W+/g, "-").toLowerCase().slice(0, 50)}` : ""}.xlsx`;
    return new Response(new Uint8Array(file), {
        headers: {
            "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            "Content-Disposition": `attachment; filename="${name}"`,
            "Cache-Control": "no-store",
        },
    });
});

import { handle, requireRealWorkspace } from "@/lib/platform/api";
import { dialnexaCatalog, requireDialnexaKey } from "@/lib/voice/dialnexa/server";

/**
 * Voices, models and languages of the workspace's Dialnexa account (for the agent builder).
 * ?language_id=lang_… keeps only the voices that speak that language.
 */
export const GET = handle(async (req) => {
    const s = await requireRealWorkspace();
    const languageId = new URL(req.url).searchParams.get("language_id") ?? "";
    return dialnexaCatalog(await requireDialnexaKey(s.workspaceId), { languageId });
});

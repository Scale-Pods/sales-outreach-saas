// Adds the sales_ templates to ScalePods' own WhatsApp account (the shared line's WABA), so the sales app
// can send templates from the shared line to workspaces that haven't connected a number.
// It creates templates on Meta, so run it once, on purpose:
//   META_SYSTEM_USER_TOKEN=... META_FALLBACK_WABA_ID=... npx tsx scripts/whatsapp_platform_templates.ts
// Add --check to only list the current status without creating anything.
import { fetchWabaTemplateStatuses, provisionWhatsAppTemplates } from "../lib/whatsapp/templates";

async function main() {
    const wabaId = process.env.META_FALLBACK_WABA_ID || "";
    const token = process.env.META_SYSTEM_USER_TOKEN || "";
    if (!wabaId || !token) throw new Error("Set META_FALLBACK_WABA_ID and META_SYSTEM_USER_TOKEN first.");
    const out = process.argv.includes("--check")
        ? await fetchWabaTemplateStatuses({ wabaId, accessToken: token })
        : await provisionWhatsAppTemplates({ wabaId, accessToken: token });
    for (const t of Object.values(out.templates)) console.log(`${t.name.padEnd(28)} ${t.status}${t.rejected_reason ? ` (${t.rejected_reason})` : ""}`);
    console.log(JSON.stringify(out.summary));
}
main().catch((e) => {
    console.error(e.message);
    process.exit(1);
});

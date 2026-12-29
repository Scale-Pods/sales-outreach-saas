import { z } from "zod";
import { HttpError, handle } from "@/lib/platform/api";
import { requireWhatsAppAccess } from "@/lib/whatsapp/auth";
import { connectWhatsAppNumber, exchangeSignupCode } from "@/lib/whatsapp/connect";
import { publicConnection } from "@/lib/whatsapp/connections";
import { latestJob, missingJobsTable, startConnectJob, withSteps } from "@/lib/whatsapp/connect-jobs";
import { readInput } from '@/lib/validation/input';

export const GET = handle(async () => {
    const s = await requireWhatsAppAccess();
    try {
        const job = await latestJob(s.workspaceId);
        return { job: job ? withSteps(job) : null };
    } catch (e) {
        if (missingJobsTable(e)) return { job: null };
        throw e;
    }
});

/**
 * Finishes Meta's Embedded Signup popup (code + IDs from its postMessage), or a manual connect with a
 * permanent token the customer pasted. Owner or admin only.
 *   POST { code, waba_id, phone_number_id }  → starts the setup as a server-side job and returns it at once;
 *                                              the job keeps running if the page is refreshed or closed
 *   GET                                      → the latest setup job (last 30 minutes) and its steps, for the page to follow
 */
export const dynamic = "force-dynamic";
export const maxDuration = 300;

const Body = z.union([
    z.object({ code: z.string().min(1), waba_id: z.string().min(1), phone_number_id: z.string().min(1), business_id: z.string().optional() }),
    z.object({ manual: z.literal(true), access_token: z.string().min(20), waba_id: z.string().min(1), phone_number_id: z.string().min(1) }),
]);

export const POST = handle(async (req) => {
    const s = await requireWhatsAppAccess({ admin: true });
    const parsed = Body.safeParse(await readInput(req, null));
    if (!parsed.success) throw new HttpError(400, "Missing the sign-up code, WhatsApp account id or phone number id. Please connect again.");
    const b = parsed.data;
    const manual = "manual" in b;
    if (!manual) {
        try {
            const job = await startConnectJob({
                workspaceId: s.workspaceId,
                userId: s.userId,
                origin: new URL(req.url).origin,
                code: b.code,
                wabaId: b.waba_id.trim(),
                phoneNumberId: b.phone_number_id.trim(),
                businessId: b.business_id ?? null,
            });
            return { job: withSteps(job) };
        } catch (e) {
            // before the connect-jobs migration runs: do it in this request, as before
            if (!missingJobsTable(e)) throw e;
        }
    }
    const accessToken = manual ? b.access_token.trim() : await exchangeSignupCode(b.code);
    const { connection, warnings } = await connectWhatsAppNumber({
        workspaceId: s.workspaceId,
        userId: s.userId,
        origin: new URL(req.url).origin,
        provider: manual ? "meta_manual" : "meta_embedded",
        accessToken,
        wabaId: b.waba_id.trim(),
        phoneNumberId: b.phone_number_id.trim(),
        businessId: manual ? null : b.business_id ?? null,
    });
    return { ok: connection.status === "active", connection: publicConnection(connection), warnings };
});

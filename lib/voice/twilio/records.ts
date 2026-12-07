import { twilio } from "@/lib/voice/vapi/server";
import { db, eq } from "@/lib/supabase/admin";

/**
 * Keeps Supabase's copy of the tenant's Twilio numbers and compliance bundles up to date
 * (tables twilio_phone_numbers / twilio_compliance_bundles, migration 8). Every write is
 * best effort: if the migration hasn't been run, Twilio flows keep working.
 */
export type TwNumber = { sid: string; number: string; friendlyName?: string | null };

const quiet = <T>(p: Promise<T>) => p.catch(() => null);

export function saveNumber(workspaceId: string, n: { sid: string; number: string; friendlyName?: string | null; country?: string | null; type?: string | null; addressSid?: string | null; bundleSid?: string | null; purchased?: boolean }) {
    const now = new Date().toISOString();
    return quiet(
        db.insert(
            "twilio_phone_numbers",
            {
                workspace_id: workspaceId,
                twilio_sid: n.sid,
                phone_number: n.number,
                friendly_name: n.friendlyName ?? null,
                ...(n.country ? { country: n.country } : {}),
                ...(n.type ? { number_type: n.type } : {}),
                ...(n.addressSid ? { address_sid: n.addressSid } : {}),
                ...(n.bundleSid ? { bundle_sid: n.bundleSid } : {}),
                ...(n.purchased ? { purchased_via: "scalepods", purchased_at: now } : {}),
                status: "active",
                last_seen_at: now,
            },
            { upsert: "workspace_id,twilio_sid" },
        ),
    );
}

/** The numbers currently on the Twilio account → Supabase (numbers no longer there are marked released). */
export async function syncNumbers(workspaceId: string, numbers: TwNumber[]) {
    if (numbers.length) {
        const now = new Date().toISOString();
        await quiet(
            db.insert(
                "twilio_phone_numbers",
                numbers.map((n) => ({ workspace_id: workspaceId, twilio_sid: n.sid, phone_number: n.number, friendly_name: n.friendlyName ?? null, status: "active", last_seen_at: now })),
                { upsert: "workspace_id,twilio_sid" },
            ),
        );
    }
    const keep = numbers.map((n) => `"${n.sid}"`).join(",");
    await quiet(db.update(`twilio_phone_numbers?workspace_id=${eq(workspaceId)}&status=eq.active${keep ? `&twilio_sid=not.in.(${keep})` : ""}`, { status: "released" }));
}

export async function syncBundles(workspaceId: string, bundles: { sid: string; name?: string | null; status?: string | null; regulationSid?: string | null; email?: string | null; validUntil?: string | null; failureReason?: string | null }[]) {
    if (!bundles.length) return;
    const now = new Date().toISOString();
    await quiet(
        db.insert(
            "twilio_compliance_bundles",
            bundles.map((b) => ({
                workspace_id: workspaceId,
                bundle_sid: b.sid,
                friendly_name: b.name ?? null,
                status: b.status ?? null,
                regulation_sid: b.regulationSid ?? null,
                email: b.email ?? null,
                valid_until: b.validUntil ?? null,
                ...(b.failureReason !== undefined ? { failure_reason: b.failureReason } : {}),
                updated_at: now,
            })),
            { upsert: "workspace_id,bundle_sid" },
        ),
    );
}

export function saveBundle(workspaceId: string, row: Record<string, unknown>) {
    return quiet(db.insert("twilio_compliance_bundles", { workspace_id: workspaceId, ...row, updated_at: new Date().toISOString() }, { upsert: "workspace_id,bundle_sid" }));
}

/** Voice numbers on the Twilio account (and a Supabase sync, at most once a minute per workspace). */
const lastSync = new Map<string, number>();
export async function listVoiceNumbers(workspaceId: string, sid: string, token: string): Promise<TwNumber[]> {
    const owned = await twilio<any>(sid, token, "/IncomingPhoneNumbers.json", { query: { PageSize: "100" } });
    const list: TwNumber[] = (owned.incoming_phone_numbers ?? []).filter((n: any) => n.capabilities?.voice).map((n: any) => ({ sid: n.sid, number: n.phone_number, friendlyName: n.friendly_name }));
    if (Date.now() - (lastSync.get(workspaceId) ?? 0) > 60_000) {
        lastSync.set(workspaceId, Date.now());
        void syncNumbers(workspaceId, list);
    }
    return list;
}

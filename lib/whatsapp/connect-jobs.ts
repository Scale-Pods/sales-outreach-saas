/**
 * Connecting a number as a server-side job: Meta's popup gives a one-time code, the job swaps it for
 * the token and runs every setup step (30 seconds to 2 minutes), writing its progress as it goes.
 * The browser only starts it and watches it, so refreshing or leaving the page changes nothing.
 * Starting again while a job for the same number is running returns that job instead of a second one.
 */
import { HttpError } from "@/lib/platform/api";
import { db, eq } from "@/lib/supabase/admin";
import { CONNECT_STEPS, connectWhatsAppNumber, exchangeSignupCode, type ConnectStep } from "./connect";
import { publicConnection } from "./connections";
import { defer } from "./defer";
import { redactSecrets } from "./meta";

export type ConnectJob = {
    id: string;
    status: "running" | "done" | "failed";
    step: string | null;
    phone_number_id: string | null;
    connection_id: string | null;
    error: string | null;
    warnings: string[];
    created_at: string;
    updated_at: string;
};

/** A job that has said nothing for this long died with its server (deploy, timeout): shown as failed. */
const STALE_MS = 6 * 60_000;
const COLS = "id,status,step,phone_number_id,connection_id,error,warnings,created_at,updated_at";

export const missingJobsTable = (e: any) => /whatsapp_connect_jobs/.test(String(e?.message)) && /exist|PGRST|42P01|schema cache/i.test(`${e?.code} ${e?.message}`);

export function withSteps(job: ConnectJob) {
    const stale = job.status === "running" && Date.now() - Date.parse(job.updated_at) > STALE_MS;
    const status = stale ? "failed" : job.status;
    const at = CONNECT_STEPS.findIndex((s) => s.key === job.step);
    return {
        ...job,
        status,
        error: stale ? "The setup was interrupted. Please connect again; nothing was half-saved that needs cleaning up." : job.error,
        steps: CONNECT_STEPS.map((s, i) => ({
            ...s,
            state: status === "done" ? "done" : i < at ? "done" : i === at ? (status === "failed" ? "failed" : "running") : "waiting",
        })),
    };
}

export async function latestJob(workspaceId: string): Promise<ConnectJob | null> {
    const since = new Date(Date.now() - 30 * 60_000).toISOString();
    const rows = await db.get<ConnectJob[]>(`whatsapp_connect_jobs?workspace_id=${eq(workspaceId)}&created_at=gte.${encodeURIComponent(since)}&select=${COLS}&order=created_at.desc&limit=1`);
    return rows[0] ?? null;
}

export async function startConnectJob(input: {
    workspaceId: string;
    userId: string;
    origin: string;
    code: string;
    wabaId: string;
    phoneNumberId: string;
    businessId?: string | null;
}): Promise<ConnectJob> {
    const running = await db.get<ConnectJob[]>(
        `whatsapp_connect_jobs?workspace_id=${eq(input.workspaceId)}&phone_number_id=${eq(input.phoneNumberId)}&status=eq.running&select=${COLS}&order=created_at.desc&limit=1`,
    );
    if (running[0] && Date.now() - Date.parse(running[0].updated_at) < STALE_MS) return running[0];

    const [job] = await db.insert<ConnectJob[]>("whatsapp_connect_jobs", {
        workspace_id: input.workspaceId,
        user_id: input.userId,
        status: "running",
        step: "exchange",
        phone_number_id: input.phoneNumberId,
        waba_id: input.wabaId,
        warnings: [],
        updated_at: new Date().toISOString(),
    });
    const touch = (patch: Record<string, unknown>) => db.update(`whatsapp_connect_jobs?id=${eq(job.id)}`, { ...patch, updated_at: new Date().toISOString() }).catch(() => undefined);

    defer(async () => {
        try {
            const token = await exchangeSignupCode(input.code);
            const { connection, warnings } = await connectWhatsAppNumber({
                workspaceId: input.workspaceId,
                userId: input.userId,
                origin: input.origin,
                provider: "meta_embedded",
                accessToken: token,
                wabaId: input.wabaId,
                phoneNumberId: input.phoneNumberId,
                businessId: input.businessId ?? null,
                onStep: async (step: ConnectStep) => {
                    await touch({ step });
                },
            });
            await touch({
                status: connection.status === "active" ? "done" : "failed",
                step: "templates",
                connection_id: connection.id,
                warnings: warnings.map(redactSecrets),
                error: connection.status === "active" ? null : publicConnection(connection).last_error,
            });
        } catch (e: any) {
            await touch({ status: "failed", error: redactSecrets(e instanceof HttpError ? e.message : e?.message || "Connecting failed.").slice(0, 500) });
        }
    });
    return job;
}

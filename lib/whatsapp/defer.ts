/**
 * Runs work after the response is sent (next/server after()), so Meta's webhook gets its 200 at once.
 * Outside a request (scripts, tests) the work starts straight away; tests can await it with settleDeferred().
 */
import { after } from "next/server";

const pending = new Set<Promise<unknown>>();

export function defer(task: () => Promise<unknown>) {
    try {
        after(task);
    } catch {
        const p = task().catch(() => undefined);
        pending.add(p);
        p.finally(() => pending.delete(p));
    }
}

export async function settleDeferred() {
    while (pending.size) await Promise.all([...pending]);
}

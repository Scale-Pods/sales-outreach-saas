import assert from "node:assert/strict";
import { acquireWorkerLock, releaseWorkerLock } from "../lib/email/worker-lock";

async function main() {
    let passed = 0;
    let failed = 0;

    async function test(name: string, fn: () => void | Promise<void>) {
        try {
            await fn();
            passed++;
        } catch (e) {
            failed++;
            console.error(`FAIL: ${name}\n`, e);
        }
    }

    await test("owned worker lock grants single holder and blocks concurrent caller", async () => {
        let holder: string | null = null;
        const fakeAdmin = {
            rpc: async (fn: string, args: Record<string, unknown>) => {
                if (fn === "try_acquire_worker_lock_owned") {
                    if (holder) return { data: null, error: null };
                    holder = `tok_${Math.random().toString(36).slice(2)}`;
                    return { data: holder, error: null };
                }
                if (fn === "release_worker_lock_owned") {
                    if (holder === args.p_owner_token) holder = null;
                    return { data: true, error: null };
                }
                return { data: null, error: { code: "PGRST202", message: "missing" } };
            },
        };

        const first = await acquireWorkerLock(fakeAdmin, "scalepods_whatsapp_tick", 150);
        const second = await acquireWorkerLock(fakeAdmin, "scalepods_whatsapp_tick", 150);
        assert.equal(first.acquired, true);
        assert.ok(first.token);
        assert.equal(second.acquired, false);
        assert.equal(second.token, null);

        // Wrong token cannot release the active holder's lock
        await releaseWorkerLock(fakeAdmin, "scalepods_whatsapp_tick", { acquired: true, token: "wrong-token" });
        const third = await acquireWorkerLock(fakeAdmin, "scalepods_whatsapp_tick", 150);
        assert.equal(third.acquired, false);

        // Owner token releases cleanly so next tick can run
        await releaseWorkerLock(fakeAdmin, "scalepods_whatsapp_tick", first);
        const fourth = await acquireWorkerLock(fakeAdmin, "scalepods_whatsapp_tick", 150);
        assert.equal(fourth.acquired, true);
    });

    await test("worker lock falls back to legacy rpc when 058 owned function is missing", async () => {
        let locked = false;
        const legacyAdmin = {
            rpc: async (fn: string) => {
                if (fn === "try_acquire_worker_lock_owned") {
                    return { data: null, error: { code: "PGRST202", message: "Could not find try_acquire_worker_lock_owned" } };
                }
                if (fn === "try_acquire_worker_lock") {
                    if (locked) return { data: false, error: null };
                    locked = true;
                    return { data: true, error: null };
                }
                if (fn === "release_worker_lock") {
                    locked = false;
                    return { data: true, error: null };
                }
                return { data: null, error: null };
            },
        };
        const a = await acquireWorkerLock(legacyAdmin, "scalepods_whatsapp_tick", 150);
        const b = await acquireWorkerLock(legacyAdmin, "scalepods_whatsapp_tick", 150);
        assert.equal(a.acquired, true);
        assert.equal(a.token, null);
        assert.equal(b.acquired, false);
        await releaseWorkerLock(legacyAdmin, "scalepods_whatsapp_tick", a);
        const c = await acquireWorkerLock(legacyAdmin, "scalepods_whatsapp_tick", 150);
        assert.equal(c.acquired, true);
    });

    console.log(`${passed} passed, ${failed} failed`);
    if (failed > 0) process.exit(1);
}

main();

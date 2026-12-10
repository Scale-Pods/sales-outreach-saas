import { runCallMonitor, runCallScheduler, runHealthWatch, runRecovery } from "./index";
import { ENGINE_TIMING } from "./config";
import { reportEngineError, sleep } from "./shared";

/**
 * Runs the engine loops inside the Next.js server process (started from instrumentation.ts when
 * VOICE_ENGINE_WORKER=on). Each loop waits for its previous pass to finish, so passes never pile
 * up. Running several servers is safe: calls are claimed atomically in Supabase and analysis is leased.
 */
const g = globalThis as unknown as { __voiceEngineWorker?: boolean };

export function startVoiceEngineWorker() {
    if (g.__voiceEngineWorker) return; // dev hot-reload / double registration
    g.__voiceEngineWorker = true;
    console.log("[voice engine] worker started: scheduler 10 s · monitor 5 s · recovery 60 s");
    loop("scheduler", ENGINE_TIMING.schedulerEveryMs, () => runCallScheduler());
    loop("monitor", ENGINE_TIMING.monitorEveryMs, () => runCallMonitor());
    loop("recovery", ENGINE_TIMING.recoveryEveryMs, () => runRecovery());
    loop("health", ENGINE_TIMING.recoveryEveryMs, () => runHealthWatch());
}

function loop(name: string, everyMs: number, pass: () => Promise<unknown>) {
    void (async () => {
        for (;;) {
            const started = Date.now();
            try {
                await pass();
            } catch (e) {
                await reportEngineError(name, e);
            }
            await sleep(Math.max(250, everyMs - (Date.now() - started)));
        }
    })();
}

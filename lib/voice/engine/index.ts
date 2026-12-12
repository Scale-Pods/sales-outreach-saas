/**
 * Voice engine: the app's own backend for calling (replaces the n8n workflows).
 *
 *   call-scheduler.ts     claims due calls and places them on Vapi          (every 10 s)
 *   call-monitor.ts       checks live calls, saves ended / unanswered ones   (every 5 s)
 *   call-events.ts        stores ended calls (Vapi webhook + monitor)
 *   call-analysis.ts      AI sentiment, lead status, note → Supabase
 *   call-alerts.ts        tenant alert / CRM webhooks + lead alert e-mails
 *   recording-archive.ts  copies recordings into the voice-recordings bucket
 *   knowledge-crawler.ts  crawls websites into the knowledge base
 *   knowledge-search.ts   answers the agent's search_knowledge_base tool
 *   health.ts             stuck / rejected work, heartbeat, developer alert e-mails (every 60 s)
 *   recovery.ts           retries unfinished analysis / recording work      (every 60 s)
 *   assistant-links.ts    points live Vapi assistants at this app
 *   worker.ts             runs the loops inside the server process
 *
 * Entry points: app/api/voice/engine/{tick,vapi-events,knowledge-search,relink}.
 */
import { runCallMonitor, fireAndForget } from "./call-monitor";
import type { Defer } from "./call-monitor";
import { runCallScheduler } from "./call-scheduler";
import { ENGINE_TIMING } from "./config";
import { runHealthWatch } from "./health";
import { runRecovery } from "./recovery";
import { reportEngineError } from "./shared";

let lastRecovery = 0;

/** One pass of everything (used by the worker loops and by an external cron hitting /tick). */
export async function runVoiceEngineTick(o: { scheduler?: boolean; monitor?: boolean; recovery?: boolean; defer?: Defer } = {}) {
    const out: Record<string, unknown> = {};
    const jobs: Promise<void>[] = [];
    if (o.monitor !== false)
        jobs.push(
            runCallMonitor(o.defer ?? fireAndForget)
                .then((r) => void (out.monitor = r))
                .catch((e) => reportEngineError("monitor", e)),
        );
    if (o.scheduler !== false)
        jobs.push(
            runCallScheduler()
                .then((r) => void (out.scheduler = r))
                .catch((e) => reportEngineError("scheduler", e)),
        );
    if (o.recovery !== false && Date.now() - lastRecovery >= ENGINE_TIMING.recoveryEveryMs) {
        lastRecovery = Date.now();
        jobs.push(
            runRecovery()
                .then((r) => void (out.recovery = r))
                .catch((e) => reportEngineError("recovery", e)),
        );
        jobs.push(
            runHealthWatch()
                .then((r) => void (out.health = r))
                .catch((e) => reportEngineError("health watch", e)),
        );
    }
    await Promise.all(jobs);
    return out;
}

export { runCallScheduler, runCallMonitor, runRecovery, runHealthWatch };

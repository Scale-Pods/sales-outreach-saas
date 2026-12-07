/**
 * Next.js server start hook. With VOICE_ENGINE_WORKER=on this server also runs the voice engine
 * loops (call scheduler, live-call monitor, recovery). Leave it off on serverless hosting and
 * call /api/voice/engine/tick from a cron instead.
 */
export async function register() {
    if (process.env.NEXT_RUNTIME === "nodejs" && process.env.VOICE_ENGINE_WORKER === "on") {
        const { startVoiceEngineWorker } = await import("./lib/voice/engine/worker");
        startVoiceEngineWorker();
    }
}

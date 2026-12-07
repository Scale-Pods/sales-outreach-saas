// Builds .env.vercel (for Vercel → Settings → Environment Variables → Import) from .env.local.
// Usage: node scripts/make-vercel-env.cjs      Prints only which keys are set / empty, never the values.
// Re-running keeps an existing VOICE_ENGINE_SECRET so it stays in sync with the Supabase script.
const fs = require("fs");
const crypto = require("crypto");

const read = (f) => {
    const env = {};
    if (!fs.existsSync(f)) return env;
    for (const l of fs.readFileSync(f, "utf8").split(/\r?\n/)) {
        const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*)$/.exec(l);
        if (m) env[m[1]] = m[2].trim().replace(/^"|"$/g, "");
    }
    return env;
};
const local = read(".env.local");
const prev = read(".env.vercel");
const v = (k) => local[k] ?? "";
const q = (x) => (/[\s#"']/.test(x) ? JSON.stringify(x) : x);
const keep = (k, fallback) => (prev[k] && !/FILL/.test(prev[k]) ? prev[k] : fallback);

const lines = [
    "# ScalePods: environment for Vercel (Project → Settings → Environment Variables → Import .env)",
    "# Generated from .env.local by scripts/make-vercel-env.cjs. Contains secrets: never commit or share.",
    "# Fill the values marked FILL before importing.",
    "",
    "# ── App ─────────────────────────────────────────────",
    "# Your production address (Vercel now, your domain later). No trailing slash.",
    `APP_PUBLIC_URL=${v("APP_PUBLIC_URL") || keep("APP_PUBLIC_URL", "https://FILL-your-project.vercel.app")}`,
    `NEXT_PUBLIC_APP_URL=${v("NEXT_PUBLIC_APP_URL") || keep("NEXT_PUBLIC_APP_URL", "https://FILL-your-project.vercel.app")}`,
    `JWT_SECRET=${q(v("JWT_SECRET") || keep("JWT_SECRET", crypto.randomBytes(48).toString("hex")))}`,
    `PLATFORM_ADMIN_EMAILS=${q(v("PLATFORM_ADMIN_EMAILS"))}`,
    "",
    "# ── Supabase ────────────────────────────────────────",
    `SUPABASE_URL=${q(v("SUPABASE_URL"))}`,
    `SUPABASE_SERVICE_ROLE_KEY=${q(v("SUPABASE_SERVICE_ROLE_KEY"))}`,
    "",
    "# ── Voice engine (replaces n8n) ─────────────────────",
    "# Vapi sends this in the x-scalepods-secret header (same value as before, so live agents keep working).",
    `VOICE_WEBHOOK_SECRET=${q(keep("VOICE_WEBHOOK_SECRET", v("N8N_VOICE_WEBHOOK_SECRET") || crypto.randomBytes(24).toString("hex")))}`,
    "# Protects /api/voice/engine/tick and /relink. Put the SAME value in the Supabase SQL script (step 5).",
    `VOICE_ENGINE_SECRET=${v("VOICE_ENGINE_SECRET") || keep("VOICE_ENGINE_SECRET", crypto.randomBytes(32).toString("hex"))}`,
    "# Off on Vercel: Supabase pg_cron calls /api/voice/engine/tick every 5 seconds instead.",
    "VOICE_ENGINE_WORKER=off",
    `ENGINE_ALERT_EMAIL=${v("ENGINE_ALERT_EMAIL") || "info@scalepods.co"}`,
    "",
    "# ── AI ──────────────────────────────────────────────",
    "# FILL if empty: ScalePods Claude key (call analysis when a workspace has no AI key + the Help assistant).",
    `ANTHROPIC_API_KEY=${q(keep("ANTHROPIC_API_KEY", v("ANTHROPIC_API_KEY")))}`,
    '# OpenAI key for "Ask AI to update the prompt" in the agent builder.',
    `IMPROVE_VOICE_AGENT_PROMPT_API_KEY=${q(v("IMPROVE_VOICE_AGENT_PROMPT_API_KEY"))}`,
    "IMPROVE_VOICE_AGENT_PROMPT_MODEL=gpt-4.1",
    "",
    "# ── E-mail (lead alerts, support tickets, engine errors): n8n workflow glYuUfq8lFggqBWZ sends via Gmail",
    `EMAIL_WEBHOOK_URL=${keep("EMAIL_WEBHOOK_URL", v("EMAIL_WEBHOOK_URL") || "https://n8n.srv1010832.hstgr.cloud/webhook/scalepods-send-email")}`,
    `SUPPORT_EMAIL=${v("SUPPORT_EMAIL") || "info@scalepods.co"}`,
    "",
    "# ── Other features (email / WhatsApp dashboards) ────",
    `INSIGHTS_ASSISTANT_WEBHOOK_URL=${q(v("INSIGHTS_ASSISTANT_WEBHOOK_URL"))}`,
    `BOT_CONTROL_WEBHOOK_URL=${q(v("BOT_CONTROL_WEBHOOK_URL"))}`,
    "",
];
fs.writeFileSync(".env.vercel", lines.join("\n"));
for (const l of lines.filter((x) => /^[A-Z]/.test(x))) {
    const [k, ...r] = l.split("=");
    const val = r.join("=");
    console.log(`${k}: ${!val || val === '""' ? "EMPTY" : /FILL/.test(val) ? "FILL" : "set"}`);
}

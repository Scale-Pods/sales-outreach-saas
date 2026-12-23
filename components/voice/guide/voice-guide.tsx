"use client";

/**
 * VOICE GUIDE — the one-time guided setup of the voice channel for new accounts.
 *
 *  - Voice-only and self-contained: progress lives in user_metadata.voice_guide (API: /api/voice/guide),
 *    saved by step id, so guides for other channels (email, WhatsApp…) can be added next to it
 *    without sharing state or step numbers.
 *  - The tour starts on the Voice overview and only covers voice pages.
 *
 *  - Shown only when /api/voice/guide says status = "active" (new sign-ups). Existing accounts,
 *    developer "view as" sessions and anyone who finished / skipped never see it again.
 *  - It does not start on login: the welcome screen appears the first time the user opens the
 *    Voice section (/dashboard/voice…). Until they press "Start", nothing is locked or redirected.
 *  - The email channel (/dashboard/email…) is never locked and the guide is hidden there.
 *  - Walks the user page by page (what each page is for), then through the real setup:
 *    Vapi account + billing -> Vapi key -> Twilio account + billing -> Twilio keys -> phone number
 *    -> agent from a template -> deploy + test call -> first campaign.
 *  - Setup steps check the workspace's real state (saved keys, numbers, agents, campaigns), so
 *    "Next" unlocks once the step is actually done.
 *  - Pages not reached yet stay locked in the sidebar until the tour ends or is skipped.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { CSSProperties, PointerEvent as ReactPointerEvent, ReactNode } from "react";
import { usePathname, useRouter } from "next/navigation";
import { LifeBuoy, ArrowLeft, ArrowRight, Check, CheckCircle2, ChevronDown, ChevronUp, Circle, ExternalLink, Loader2, PartyPopper, Sparkles, X } from "lucide-react";
import { Checkbox, toast } from "@/components/saas/ui";
import { openHelp } from "@/components/support/open-help";
import { setGuideStep, useSetupFlags } from "@/lib/voice/setup/guide-bus";
import type { SetupFlags } from "@/lib/voice/setup/guide-bus";
import { useVoiceProfile } from "@/lib/voice/use-profile";
import { STACKS, type VoiceStack } from "@/lib/voice/stack";

/** null = could not be detected from the provider's API */
type Live = { aiKey: boolean; vapi: boolean; twilio: boolean; numbers: number; agents: number; deployed: number; campaigns: number; vapiCard: boolean | null; vapiAutoReload: boolean | null; twilioUpgraded: boolean | null; twilioNumbers: number; notInVapi: string[]; approvedBundles: number; pendingBundles: number; hasLeads: boolean; liveCampaigns: number; maqsamRequested: boolean };
type Step = {
    id: string;
    phase: "Welcome" | "Tour" | "Setup" | "Launch";
    href: string;
    hash?: string;
    /** sidebar item to point at */
    nav?: string;
    title: string;
    lines: string[];
    links?: { label: string; href: string }[];
    /** done when this returns true (Next unlocks) */
    check?: (l: Live) => boolean;
    checkLabel?: string;
    /** several detected conditions, all must be true (null = not detectable → user confirms) */
    checks?: { label: string; ok: (l: Live) => boolean | null }[];
    /** pick-one buttons: each jumps to the step it names (the guide then follows that path) */
    choices?: { label: string; hint: string; to: string }[];
    /** highlighted instruction box */
    callout?: { title: string; body: string };
    /** the user confirms it themselves (things no API can tell us, e.g. a card on Vapi) */
    confirm?: string;
    /** where that confirmation is saved (workspace setting shared with Agent studio) */
    flag?: keyof SetupFlags;
    /** several confirmations in one step, all needed (auto = ticked by itself when detected) */
    confirms?: { label: string; flag: keyof SetupFlags; auto?: (l: Live) => boolean }[];
    /** "Skip this step" allowed */
    optional?: boolean;
    /** Skip goes to this step instead of the next one */
    skipTo?: string;
    /** Next goes to this step (instead of the next one) once the step is done */
    nextWhenDone?: string;
    /** when the page reports the step's own press (guideDid), go to this step instead of the next one */
    didTo?: string;
    modal?: boolean;
    /** do not move on by itself when the check passes */
    manualNext?: boolean;
    /** highlighted "we can do it for you" box that opens a support ticket */
    support?: { title: string; body: string; subject: string; category: string; message?: string };
};

const STUDIO = "/dashboard/voice/setup";

/** The Google Sheet steps belong to Option B; the Excel step to Option A. The one not chosen is skipped everywhere. */
const SHEET_STEPS = new Set(["leads-upload", "sheet-fill", "sheet-import", "sheet-results"]);
const hiddenStep = (id: string, viaSheet: boolean) => (viaSheet ? id === "leads-fill" || id === "leads-add" : SHEET_STEPS.has(id));

const TWILIO_STEPS: Step[] = [
    {
        id: "welcome",
        phase: "Welcome",
        href: "/dashboard/voice",
        modal: true,
        title: "Set up AI voice calling",
        lines: [
            "In about 15 minutes you'll have an AI voice agent calling your leads, with every call recorded, transcribed and sorted by outcome.",
            "I'll show you what each page is for, then set everything up with you step by step.",
        ],
    },
    {
        id: "voice",
        phase: "Tour",
        href: "/dashboard/voice",
        nav: "/dashboard/voice",
        title: "Voice overview",
        lines: ["The voice control room: live calls right now, today's calls, answer rate and positive outcomes.", "Once your campaign runs, this is where you watch it."],
    },
    {
        id: "studio",
        phase: "Tour",
        href: STUDIO,
        nav: STUDIO,
        title: "Agent studio",
        lines: [
            "Everything for your AI caller is built here: connecting Vapi and Twilio, phone numbers, and your agents.",
            "There are 20 ready-made agents (sales, real estate, HR, clinics, collections…). Pick one and it comes with a full script, voice, voicemail handling and call analysis.",
        ],
    },
    {
        id: "campaigns",
        phase: "Tour",
        href: "/dashboard/voice/campaigns",
        nav: "/dashboard/voice/campaigns",
        title: "Campaigns",
        lines: ["A campaign is a list of leads + an agent + a phone number + when to call (days, hours, retries).", "Press Launch and calls go out by themselves, up to 4 at the same time."],
    },
    {
        id: "logs",
        phase: "Tour",
        href: "/dashboard/voice/logs",
        nav: "/dashboard/voice/logs",
        title: "Call logs",
        lines: ["Every call with its recording, transcript, summary, sentiment and the lead status the AI picked.", "Voicemails, gatekeepers and AI call screeners are detected and labelled for you."],
    },
    {
        id: "analytics",
        phase: "Tour",
        href: "/dashboard/voice/analytics",
        nav: "/dashboard/voice/analytics",
        title: "Analytics",
        lines: ["Charts for your calls: outcomes, answer rate, best hours to call and cost per positive lead.", "That's the tour. Now let's set up your first AI agent together."],
    },
    {
        id: "vapi-account",
        phase: "Setup",
        href: STUDIO,
        hash: "setup",
        nav: STUDIO,
        title: "1. Create your Vapi account and add your card",
        lines: [
            "Vapi is the AI voice engine your agent runs on. You pay Vapi directly for call minutes (roughly $0.05 to $0.15 per minute).",
            "Sign up for free, then open Billing, add your card and buy some credits ($10 is plenty to start).",
        ],
        callout: {
            title: "Important: turn on auto-recharge",
            body: "On the same Billing page enable Auto-reload: when the balance drops below $5, recharge $10. Without it, calls stop the moment your credits run out.",
        },
        links: [
            { label: "Sign up on Vapi", href: "https://dashboard.vapi.ai" },
            { label: "Open Vapi billing", href: "https://dashboard.vapi.ai/org/billing" },
        ],
        // Vapi has no API to read the card or auto-reload, so both are confirmed here, together
        confirms: [
            { label: "I've created my Vapi account", flag: "accountCreated", auto: (l) => l.vapi },
            { label: "I've added my card and turned on auto-recharge ($5 → $10)", flag: "billingConfirmed" },
        ],
    },
    {
        id: "vapi-key",
        phase: "Setup",
        href: STUDIO,
        hash: "setup",
        nav: STUDIO,
        title: "2. Connect your Vapi private key",
        lines: [
            "In Vapi, open Organization → API Keys and copy the Private key (not the public one).",
            "Paste it into “Connect your Vapi private API key” on this page and press Connect.",
        ],
        links: [{ label: "Open Vapi API keys", href: "https://dashboard.vapi.ai/org/api-keys" }],
        check: (l) => l.vapi,
        checkLabel: "Vapi connected",
    },
    {
        id: "twilio-account",
        phase: "Setup",
        href: STUDIO,
        hash: "setup",
        nav: STUDIO,
        title: "3. Create your Twilio account",
        lines: ["Twilio gives you the phone number your agent calls from. Sign up for free; you'll add a card in step 5."],
        links: [{ label: "Sign up on Twilio", href: "https://www.twilio.com/try-twilio" }],
        check: (l) => l.twilio,
        confirm: "I've created my Twilio account",
        flag: "twilioCreated",
    },
    {
        id: "twilio-key",
        phase: "Setup",
        href: STUDIO,
        hash: "setup",
        nav: STUDIO,
        title: "4. Connect Twilio",
        lines: ["On the Twilio Console home page, copy the Account SID and the Auth Token.", "Paste both into “Connect Twilio” on this page."],
        links: [{ label: "Open Twilio Console", href: "https://console.twilio.com" }],
        check: (l) => l.twilio,
        checkLabel: "Twilio connected",
    },
    {
        id: "twilio-billing",
        phase: "Setup",
        href: STUDIO,
        hash: "setup",
        nav: STUDIO,
        title: "5. Upgrade Twilio (add a card)",
        lines: ["A free Twilio trial can only call numbers you verify. Upgrade the account by adding a card so your agent can call real leads."],
        callout: {
            title: "Recommended: auto-recharge on Twilio too",
            body: "In Twilio Billing turn on Auto-recharge (for example: when the balance falls below $5, add $10) so your number never stops working.",
        },
        links: [
            { label: "Upgrade Twilio", href: "https://console.twilio.com/us1/billing/manage-billing/upgrade" },
            { label: "Twilio billing", href: "https://console.twilio.com/us1/billing/manage-billing/billing-overview" },
        ],
        checks: [{ label: "Twilio account upgraded (card added)", ok: (l) => l.twilioUpgraded }],
        confirm: "I've added my card on Twilio",
        flag: "twilioBillingConfirmed",
        support: {
            title: "Want us to get the number for you?",
            body: "Countries like the UK, EU and Australia need business documents. Our team can buy the number and handle the documents with you.",
            subject: "Please help me buy a phone number",
            category: "phone_numbers",
        },
    },
    {
        id: "number",
        phase: "Setup",
        href: STUDIO,
        hash: "setup",
        nav: STUDIO,
        title: "6. Get a phone number",
        lines: [
            "Search and buy a number in any country under “Need a number? Buy one in any country from here” (US local ≈ $1.15/month). Countries that need documents get a “Start compliance” button: fill in your details, upload the documents and submit; Twilio approves in 1–3 business days.",
            "Already have numbers on Twilio? Connect one to Vapi with one click below, then you can move on.",
        ],
        check: (l) => l.numbers > 0,
        checkLabel: "Phone number connected to Vapi",
        support: {
            title: "Want us to get the number for you?",
            body: "Countries like the UK, EU and Australia need business documents. Our team can buy the number and handle the documents with you.",
            subject: "Please help me buy a phone number",
            category: "phone_numbers",
        },
    },
    {
        id: "ai-key",
        phase: "Setup",
        href: STUDIO,
        hash: "setup",
        nav: STUDIO,
        title: "7. Connect your AI key for call analysis",
        lines: [
            "After every call an AI reads the transcript and decides the lead stage, the sentiment and writes the short note you see in Call logs. It also decides who gets an alert e-mail.",
            "Add your own Anthropic (recommended) or OpenAI key so this runs on your account: usually $0.01–0.05 per answered call; voicemails and unanswered calls cost nothing.",
        ],
        callout: { title: "Where to get the key", body: "Anthropic: console.anthropic.com → Settings → API keys (add billing under Plans & Billing). OpenAI: platform.openai.com → API keys. Paste it in “Connect your AI key” on this page; we test it before saving." },
        links: [
            { label: "Anthropic API keys", href: "https://console.anthropic.com/settings/keys" },
            { label: "OpenAI API keys", href: "https://platform.openai.com/api-keys" },
        ],
        check: (l) => l.aiKey,
        checkLabel: "AI key connected",
    },
    {
        id: "template",
        phase: "Setup",
        href: STUDIO,
        hash: "templates",
        nav: STUDIO,
        title: "8. Pick your agent template",
        lines: [
            "Choose the template closest to your business and press “Use template”. Or press “Build from scratch” to write your own, with help on each step.",
            "It comes with a full script, voice, gatekeeper and voicemail handling, and the matching call-analysis statuses.",
        ],
        check: (l) => l.agents > 0,
        checkLabel: "Agent created",
    },
    {
        id: "deploy",
        phase: "Setup",
        href: STUDIO,
        hash: "agents",
        nav: STUDIO,
        title: "9. Make it yours, deploy and test",
        lines: [
            "Go through the builder steps: your company name, the script, a voice, your knowledge base and your phone number. Then press “Deploy to Vapi” on the last step.",
            "On that same step, type your own mobile number and press “Call me” to hear it. When you're happy, press the green “Finish” button and the guide moves on.",
        ],
        check: (l) => l.deployed > 0,
        checkLabel: "Agent deployed to Vapi",
        // stay here after deploying so the test call can be made; "Finish" or "Next" moves on
        manualNext: true,
    },
    {
        id: "campaign",
        phase: "Launch",
        href: "/dashboard/voice/campaigns",
        nav: "/dashboard/voice/campaigns",
        title: "10. Create your first campaign",
        lines: [
            "Press “New campaign”. Give it a name, pick your agent and phone number, then choose the calling days, hours and how many times each lead is called.",
            "Press Create. Your campaign opens and the guide shows you how to add your leads.",
        ],
        check: (l) => l.campaigns > 0,
        checkLabel: "Campaign created",
    },
    {
        id: "leads-template",
        phase: "Launch",
        href: "/dashboard/voice/campaigns",
        nav: "/dashboard/voice/campaigns",
        title: "11. Choose how to add your leads",
        lines: [
            "Inside your campaign there are two ways to add leads, both highlighted now. Pick whichever you prefer:",
            "Option A: download the Excel template, fill it in and upload it. Option B: get a ready-made Google Sheet, add your leads there and import them. With the sheet, every call's result (status, sentiment, notes) is also written back into it.",
            "Not inside the campaign? Click it in the Campaigns list first. Choose your option below and the guide follows it. Leads already added? Press Next to go straight to launch.",
        ],
        choices: [
            { label: "Option A: Excel or CSV file", hint: "Download the template, fill it in and upload it.", to: "leads-fill" },
            { label: "Option B: Google Sheet", hint: "Get a ready-made sheet, add leads there, and see every call's result in it.", to: "leads-upload" },
        ],
        check: (l) => l.hasLeads,
        checkLabel: "Leads added",
        manualNext: true,
        nextWhenDone: "launch",
    },
    {
        id: "leads-fill",
        phase: "Launch",
        href: "/dashboard/voice/campaigns",
        nav: "/dashboard/voice/campaigns",
        title: "12. Option A: upload an Excel or CSV file",
        lines: [
            "Press “Download template”, open it in Excel or Google Sheets and add one lead per row. Replace the example row. At least the phone number and first name; the other columns make the call more personal.",
            "Drop the saved file onto “Drop your Excel (.xlsx) or CSV file here” (or click it) and pick the country for numbers without +. The guide moves on by itself as soon as your file is loaded.",
            "Prefer the Google Sheet? Press Back and choose Option B.",
        ],
        callout: {
            title: "Phone numbers: always + and the country code",
            body: "Type numbers like +919876543210 or +14155550123. The template's phone column is set to Text so Excel keeps every digit; if you paste from another sheet and see 9.19E+11, paste again into the template. Google Sheets: File → Download → Excel (.xlsx).",
        },
        check: (l) => l.hasLeads,
        checkLabel: "File chosen",
        manualNext: true,
        nextWhenDone: "launch",
    },
    {
        id: "leads-add",
        phase: "Launch",
        href: "/dashboard/voice/campaigns",
        nav: "/dashboard/voice/campaigns",
        title: "12b. Check the columns and add the leads",
        lines: [
            "Check that each of your columns is matched to the right field (we guess them from the column names). Phone is required.",
            "Press the blue “Add leads” button. We show how many leads were added and why any row was skipped.",
        ],
        check: (l) => l.hasLeads,
        checkLabel: "Leads added",
        manualNext: true,
        nextWhenDone: "launch",
        didTo: "launch",
    },
    {
        id: "leads-upload",
        phase: "Launch",
        href: "/dashboard/voice/campaigns",
        nav: "/dashboard/voice/campaigns",
        title: "13. Option B: create your Google Sheet",
        lines: [
            "In the “Google Sheet” card, check your Google e-mail (it's filled in for you) and press “Create my Google Sheet”. We build a sheet with the right columns and share it with you as an editor. It appears in “Shared with me” in your Google Drive and opens from the card.",
            "Already have your own sheet? Choose “Use your own sheet” in the same card: share it with the e-mail shown, type back the confirmation code we write into it, then pick the tab and the phone column.",
            "Using Excel or CSV instead? Press Back and choose Option A.",
        ],
        optional: true,
        skipTo: "launch",
    },
    {
        id: "sheet-fill",
        phase: "Launch",
        href: "/dashboard/voice/campaigns",
        nav: "/dashboard/voice/campaigns",
        title: "14. Add your leads in the sheet",
        lines: [
            "Press “Open the sheet”. Add one lead per row in the blue columns: at least the phone number and first name. Row 2 is only an example (it's never added), so overwrite or delete it.",
            "Don't rename the header row, because we find the columns by their names. You can add your own columns to the right.",
        ],
        callout: {
            title: "Phone numbers: always + and the country code",
            body: "Type numbers like +919876543210 or +14155550123. The phone column is plain text so the + stays. If a number shows as =919876543210, we fix it when adding the leads.",
        },
        optional: true,
        skipTo: "launch",
    },
    {
        id: "sheet-import",
        phase: "Launch",
        href: "/dashboard/voice/campaigns",
        nav: "/dashboard/voice/campaigns",
        title: "15. Add the leads from the sheet",
        lines: [
            "Press “Add leads from the sheet” (in the Google Sheet card, or in Upload leads). We read the sheet, match the columns by name and add every lead in one go. Leads already added are skipped, so you can press it again after adding more rows.",
            "We show how many were added and why any row was skipped. Up to 2,000 rows at a time.",
        ],
        check: (l) => l.hasLeads,
        checkLabel: "Leads added",
        optional: true,
        skipTo: "launch",
    },
    {
        id: "sheet-results",
        phase: "Launch",
        href: "/dashboard/voice/campaigns",
        nav: "/dashboard/voice/campaigns",
        title: "16. Choose what is written back to the sheet",
        lines: [
            "After every call the result is written into the lead's row. In the Google Sheet card, tick “Write call results” and choose which results go in and in which column: status, sentiment, notes, next action, interest, outcome, duration, call time, call number, appointment and recording link. Missing columns are added for you. Press Save.",
            "“Update sheet with past calls” fills in calls made before. “Delete sheet” moves a ready-made sheet to the trash; “Disconnect” only unlinks it. Deleting the campaign also deletes its ready-made sheet.",
        ],
        optional: true,
    },
    {
        id: "launch",
        phase: "Launch",
        href: "/dashboard/voice/campaigns",
        nav: "/dashboard/voice/campaigns",
        title: "17. Launch the campaign",
        lines: [
            "Press the green “Launch” button at the top of your campaign.",
            "Calls start within a minute when you're inside your calling days and hours, up to 4 at the same time. Outside those hours they wait and start by themselves.",
        ],
        check: (l) => l.liveCampaigns > 0,
        checkLabel: "Campaign launched",
    },
    {
        id: "watch",
        phase: "Launch",
        href: "/dashboard/voice/campaigns",
        nav: "/dashboard/voice/campaigns",
        title: "18. See how it works",
        lines: [
            "The cards at the top update live: Live now (calls ringing or talking), Dialed, Connected, and Positive (leads the AI marked interested).",
            "Click any lead below to see each call: status, length, the AI's note and lead stage, and the recording. Real conversations are never called again; leads who didn't answer are retried on your schedule.",
        ],
    },
    {
        id: "results",
        phase: "Launch",
        href: "/dashboard/voice/logs",
        nav: "/dashboard/voice/logs",
        title: "19. Watch the results in Call logs",
        lines: [
            "Every call from every campaign lands here with the recording, transcript, AI summary and lead stage. Positive leads are flagged so you can follow up fast.",
            "Below the list, “Automation runs” shows each step the system took (call placed, analysed, alert sent), so you can always see what happened.",
        ],
    },
    {
        id: "done",
        phase: "Launch",
        href: "/dashboard/voice",
        modal: true,
        title: "You're all set!",
        lines: ["Your workspace is ready. Every page is unlocked now. You can find help any time under Help & support."],
    },
];

/* ───────── Setup steps for the other two voice setups ───────── */

const studioStep = (s: Omit<Step, "phase" | "href" | "hash" | "nav">): Step => ({ phase: "Setup", href: STUDIO, hash: "setup", nav: STUDIO, ...s });

const MAQSAM_HELP = {
    title: "Questions about the Maqsam number?",
    body: "Maqsam asks for your trade licence (from the UAE, Saudi Arabia, Qatar, Kuwait, Bahrain or Oman) and has to switch on the line for Vapi, so our team does this with you. Ask here if you are unsure what to send, or if something changed.",
    subject: "Maqsam setup: question about my number",
    category: "phone_numbers",
    message: "Setup: Maqsam + Vapi\nWhat do you need to know or change? (please do not write passwords or API keys here):",
};

const MAQSAM_REQUEST_STEPS: Step[] = [
    studioStep({
        id: "maqsam-request",
        title: "3. Ask for your Maqsam number",
        lines: [
            "In the Gulf (UAE, Saudi Arabia, Qatar, Kuwait, Bahrain, Oman) your number comes from Maqsam. Maqsam asks for your company's trade licence from the country you want the number in (KYC) and has to switch on the line for Vapi, so we do this part for you.",
            "Fill in “Get my Maqsam number” on this page and send it. We e-mail you for a copy of your trade licence and for your Vapi details, get the number from Maqsam and connect it to your Vapi account ourselves. You never type SIP details. Never write a password or API key in a ticket; reply to our e-mail instead.",
        ],
        callout: { title: "Send it early", body: "Getting a number can take some time. Send the request now and carry on building and deploying your agent while we work on it. You do not need the number for that. Once we connect it, it shows up in your account and you can create your campaign." },
        check: (l) => l.maqsamRequested || l.twilio,
        checkLabel: "Request sent to ScalePods",
        support: MAQSAM_HELP,
    }),
];

const DIALNEXA_HELP = {
    title: "Stuck on KYC or getting a number?",
    body: "KYC and Indian number compliance are handled by Dialnexa. Our team can follow it up with them with you.",
    subject: "Please help me with Dialnexa KYC or my phone number",
    category: "phone_numbers",
};

const DIALNEXA_STEPS: Step[] = [
    studioStep({
        id: "dialnexa-account",
        title: "1. Create your Dialnexa account and start KYC",
        lines: [
            "Dialnexa runs both the AI agent and the phone line in India, so this is the only voice account you need. You pay Dialnexa directly, in rupees.",
            "Sign up and start KYC right away, because approval usually takes one business day. Have your company's legal name, a registration proof (certificate of incorporation or Udyam) and a tax proof (GST certificate or business PAN) ready, each as a PDF, PNG or JPG up to 5 MB. Then add balance to the wallet.",
        ],
        callout: { title: "Why on Dialnexa's site?", body: "Dialnexa does not let other apps create accounts, send KYC documents or add money. Everything after these three things is done in ScalePods." },
        links: [{ label: "Sign up on Dialnexa", href: "https://app.dialnexa.com" }],
        confirms: [{ label: "I've created my Dialnexa account and started KYC", flag: "dialnexaCreated", auto: (l) => l.vapi }],
        support: DIALNEXA_HELP,
    }),
    studioStep({
        id: "dialnexa-key",
        title: "2. Connect your Dialnexa API key",
        lines: ["In Dialnexa open Settings → API Keys, create a key and copy it (it looks like key_id:secret).", "Paste it into “Connect Dialnexa” on this page and press Verify & connect."],
        links: [{ label: "Dialnexa docs", href: "https://dialnexa.com/docs/introduction" }],
        check: (l) => l.vapi,
        checkLabel: "Dialnexa connected",
        support: {
            title: "Can't find or connect the key?",
            body: "Our team can walk you through creating the API key in Dialnexa.",
            subject: "Dialnexa setup: help with my API key",
            category: "setup",
            message: "Setup: Dialnexa\nStep: API key\nWhat went wrong (please do not paste the key here):",
        },
    }),
    studioStep({
        id: "dialnexa-wallet",
        title: "3. Check your balance and KYC",
        lines: [
            "We read your Dialnexa wallet and show the balance on this page. If it is empty, add balance in Dialnexa and press Check again.",
            "Dialnexa does not share KYC status with other apps. When Dialnexa shows your KYC as approved on its Phone Numbers page, confirm it here.",
        ],
        confirms: [{ label: "My Dialnexa KYC is approved", flag: "dialnexaKyc", auto: (l) => l.numbers > 0 }],
        support: DIALNEXA_HELP,
    }),
    studioStep({
        id: "dialnexa-number",
        title: "4. Get your phone number",
        lines: [
            "Pick a country (India or another one Dialnexa sells in), search for a number and buy it right here in “Get your phone number”. It is charged to your Dialnexa wallet, and Dialnexa activates it in a moment. You do not need Twilio.",
            "Pick a number of your own rather than a shared one if the agent should also answer calls: shared numbers can only call out.",
        ],
        check: (l) => l.numbers > 0,
        checkLabel: "Phone number found",
        support: DIALNEXA_HELP,
    }),
];

const patch = (s: Step, over: Partial<Step>): Step => ({ ...s, ...over });

/** The guide for a workspace's voice setup: the same tour and campaign steps, its own accounts. */
function buildSteps(stack: VoiceStack): Step[] {
    if (stack === "twilio_vapi") return TWILIO_STEPS;
    const names = STACKS[stack];
    const byId = new Map(TWILIO_STEPS.map((s) => [s.id, s]));
    const accounts = stack === "maqsam_vapi" ? [byId.get("vapi-account")!, byId.get("vapi-key")!, ...MAQSAM_REQUEST_STEPS] : DIALNEXA_STEPS;
    const before = TWILIO_STEPS.filter((s) => s.phase === "Welcome" || s.phase === "Tour").map((s) =>
        s.id === "studio" ? patch(s, { lines: [`Everything for your AI caller is built here: connecting ${names.voice === names.telephony ? names.voice : `${names.voice} and ${names.telephony}`}, phone numbers, and your agents.`, s.lines[1]] }) : s,
    );
    // from the AI key onwards the steps are shared. Maqsam: the agent is built and deployed while we arrange the number; the number is attached by us later
    const tail = TWILIO_STEPS.slice(TWILIO_STEPS.findIndex((s) => s.id === "ai-key")).map((s) => s);
    // one running number over all the numbered steps
    let n = 0;
    const number = (s: Step) => (/^\d+\. /.test(s.title) ? patch(s, { title: s.title.replace(/^\d+/, String(++n)) }) : s);
    const numbered = [...accounts, ...tail].map(number).map((s) =>
        s.id === "launch" && stack === "maqsam_vapi"
            ? patch(s, {
                  title: s.title.replace(/Launch the campaign/, "Launch when your number is connected"),
                  lines: [
                      "Everything is ready. If our team has already connected your Maqsam number, press the green “Launch” button at the top of your campaign. Calls start within a minute inside your calling days and hours.",
                      "If the number is not connected yet, Launch tells you so. Nothing is lost: as soon as we connect it, the number is attached to your agent and campaign automatically and you can press Launch. You can finish this guide now.",
                  ],
                  // not a task: Next is always open, because the number may not be connected yet
                  check: undefined,
                  checkLabel: undefined,
              })
            : s.id !== "deploy"
            ? s
            : patch(s, {
                  lines: [
                      stack === "dialnexa"
                          ? "Go through the builder steps: your company name, the script, a voice, your knowledge base and your phone number. Then press “Deploy to Dialnexa” on the last step."
                          : s.lines[0],
                      stack === "maqsam_vapi"
                          ? "Your Maqsam number is attached by us later, so the phone number step can stay empty for now. Deploy the agent, then test how it talks with “Talk to assistant” in your Vapi dashboard (Assistants → your agent). When the number is connected, a phone test call and your campaigns work too."
                          : s.lines[1],
                  ],
                  checkLabel: `Agent deployed to ${names.voice}`,
              }),
    );
    return [...before, ...numbered];
}

const STEPS: Record<VoiceStack, Step[]> = { twilio_vapi: buildSteps("twilio_vapi"), maqsam_vapi: buildSteps("maqsam_vapi"), dialnexa: buildSteps("dialnexa") };

/** Pages that never lock. */
const ALWAYS_OPEN = ["/dashboard/support", "/dashboard/email"];

type Ctx = {
    active: boolean;
    highlight: string | null;
    isLocked: (href: string) => boolean;
};
const VoiceGuideCtx = createContext<Ctx>({ active: false, highlight: null, isLocked: () => false });
export const useVoiceGuide = () => useContext(VoiceGuideCtx);

const save = (body: Record<string, unknown>) =>
    fetch("/api/voice/guide", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(() => undefined);

/** progress is stored by step id, so adding / removing steps never shifts anyone's place */
/** steps that were merged away → where saved progress continues */
const RENAMED: Record<string, string> = { test: "deploy" };
const indexOf = (steps: Step[], id: unknown) => {
    const i = steps.findIndex((x) => x.id === (RENAMED[String(id)] ?? id));
    if (i >= 0) return i;
    // saved on a step another voice setup has (the answers were changed): start that setup's account steps
    return id && id !== "welcome" ? Math.max(0, steps.findIndex((x) => x.phase === "Setup")) : 0;
};

type GuideState = { active: boolean; step: number; maxStep: number; name: string };

const pathMatches = (pathname: string, href: string) => pathname === href || (href !== "/dashboard" && pathname.startsWith(href + "/"));

export function VoiceGuideProvider({ children }: { children: ReactNode }) {
    const [saved, setSaved] = useState<{ active: boolean; stepId: string; maxStepId: string; name: string } | null>(null);
    useEffect(() => {
        fetch("/api/voice/guide", { cache: "no-store" })
            .then((r) => (r.ok ? r.json() : null))
            .then((d) => setSaved(d?.show ? { active: true, stepId: d.stepId, maxStepId: d.maxStepId, name: d.name ?? "" } : { active: false, stepId: "welcome", maxStepId: "welcome", name: "" }))
            .catch(() => setSaved({ active: false, stepId: "welcome", maxStepId: "welcome", name: "" }));
    }, []);

    // the guide waits for the qualifying questions: their answers decide which accounts it sets up
    const voice = useVoiceProfile();
    const steps = STEPS[voice.stack];
    const answered = voice.loaded && (!!voice.profile || voice.existing || voice.failed);
    const state = useMemo<GuideState | null>(() => {
        if (!saved) return null;
        const step = indexOf(steps, saved.stepId);
        return { active: saved.active && answered, step, maxStep: Math.max(step, indexOf(steps, saved.maxStepId)), name: saved.name };
    }, [saved, steps, answered]);
    const setState = useCallback((s: GuideState) => setSaved({ active: s.active, stepId: steps[s.step].id, maxStepId: steps[s.maxStep].id, name: s.name }), [steps]);

    // Start only from the Voice section: before "Start" is pressed the guide waits until the user opens
    // /dashboard/voice…; once started it continues on every page except the email channel.
    const pathname = usePathname();
    const inVoice = pathname === "/dashboard/voice" || pathname.startsWith("/dashboard/voice/");
    const onEmail = pathname === "/dashboard/email" || pathname.startsWith("/dashboard/email/");
    const started = !!state && (state.step > 0 || state.maxStep > 0);
    const active = !!state?.active && (started || inVoice) && !onEmail;
    const step = state ? steps[state.step] : null;

    const unlocked = useMemo(() => {
        if (!state) return new Set<string>();
        const s = new Set<string>(ALWAYS_OPEN);
        steps.slice(0, Math.max(state.step, state.maxStep) + 1).forEach((x) => s.add(x.href));
        return s;
    }, [state, steps]);

    const isLocked = useCallback((href: string) => active && ![...unlocked].some((u) => pathMatches(href, u) || href === u), [active, unlocked]);

    const ctx = useMemo<Ctx>(() => ({ active, highlight: active && step ? step.nav ?? null : null, isLocked }), [active, step, isLocked]);

    return (
        <VoiceGuideCtx.Provider value={ctx}>
            {children}
            {active && state && <Coach steps={steps} stack={voice.stack} state={state} setState={setState} unlocked={unlocked} />}
        </VoiceGuideCtx.Provider>
    );
}

/** Real setup progress for the workspace — read on the server from Supabase, Vapi and Twilio (polled while a setup step is open). */
const EMPTY: Live = { aiKey: false, vapi: false, twilio: false, numbers: 0, agents: 0, deployed: 0, campaigns: 0, vapiCard: null, vapiAutoReload: null, twilioUpgraded: null, twilioNumbers: 0, notInVapi: [], approvedBundles: 0, pendingBundles: 0, hasLeads: false, liveCampaigns: 0, maqsamRequested: false };
function useLive(enabled: boolean) {
    const [live, setLive] = useState<Live>(EMPTY);
    const [checking, setChecking] = useState(false);
    const [ready, setReady] = useState(false);
    const busy = useRef(false);
    const again = useRef(false);
    const refresh = useCallback(async (fresh = false): Promise<void> => {
        if (busy.current) {
            // a key was just saved while a check was running: that check may predate it, so check again right after
            if (fresh) again.current = true;
            return;
        }
        if (!fresh && document.hidden) return;
        busy.current = true;
        setChecking(true);
        const d = await fetch(`/api/voice/setup-status${fresh ? "?fresh=1" : ""}`, { cache: "no-store", signal: AbortSignal.timeout(25_000) })
            .then((r) => (r.ok ? r.json() : null))
            .catch(() => null);
        if (d) {
            const b = d.vapi?.billing;
            const ar = b?.autoReload;
            setLive({
                aiKey: !!d.aiKey,
                // "vapi" = the AI voice account, "twilio" = the phone line of this workspace's setup
                vapi: d.stack === "dialnexa" ? !!d.dialnexa?.connected : !!d.vapi?.connected,
                twilio: d.stack === "dialnexa" ? !!d.dialnexa?.connected : d.stack === "maqsam_vapi" ? !!d.maqsam?.connected : !!d.twilio?.connected,
                numbers: d.numbers ?? 0,
                agents: d.agents ?? 0,
                deployed: d.deployed ?? 0,
                campaigns: d.campaigns ?? 0,
                vapiCard: b?.known ? !!b.hasCard : null,
                vapiAutoReload: ar && ar.threshold !== null && ar.amount !== null ? ar.threshold >= 5 && ar.amount >= 10 : null,
                twilioUpgraded: typeof d.twilio?.upgraded === "boolean" ? d.twilio.upgraded : null,
                twilioNumbers: d.twilio?.numbers ?? 0,
                notInVapi: d.twilio?.notInVapi ?? [],
                approvedBundles: d.twilio?.approvedBundles ?? 0,
                pendingBundles: d.twilio?.pendingBundles ?? 0,
                hasLeads: !!d.hasLeads,
                liveCampaigns: d.liveCampaigns ?? 0,
                maqsamRequested: !!d.maqsam?.requested,
            });
            setReady(true);
        }
        setChecking(false);
        busy.current = false;
        if (again.current) {
            again.current = false;
            void refresh(true);
        }
    }, []);
    useEffect(() => {
        if (!enabled) return;
        refresh();
        const t = setInterval(() => refresh(), 8000);
        const onCreds = () => refresh(true);
        window.addEventListener("sp:server-creds", onCreds);
        return () => {
            clearInterval(t);
            window.removeEventListener("sp:server-creds", onCreds);
        };
    }, [enabled, refresh]);
    return { live, checking, ready };
}

const onHelpToggle = (changed: () => void) => {
    window.addEventListener("scalepods:help-toggle", changed);
    return () => window.removeEventListener("scalepods:help-toggle", changed);
};

function Coach({
    steps,
    stack,
    state,
    setState,
    unlocked,
}: {
    steps: Step[];
    stack: VoiceStack;
    state: GuideState;
    setState: (s: GuideState) => void;
    unlocked: Set<string>;
}) {
    const router = useRouter();
    const pathname = usePathname();
    const idx = state.step;
    const step = steps[idx];
    const confirms = step.confirms ?? (step.confirm && step.flag ? [{ label: step.confirm, flag: step.flag }] : []);
    const isTask = !!(step.check || step.checks || confirms.length);
    const { live, checking, ready } = useLive(isTask);
    const [flags, patchFlags] = useSetupFlags();
    const isTicked = (c: { flag: keyof SetupFlags; auto?: (l: Live) => boolean }) => !!flags[c.flag] || !!c.auto?.(live);
    const confirmed = confirms.length > 0 && confirms.every(isTicked);
    const [minimised, setMinimised] = useState(false);
    const [spot, setSpot] = useState<Rect[]>([]);
    const panel = useMovablePanel(spot, step.id);
    const [askSkip, setAskSkip] = useState(false);
    // ScalePods AI or a support ticket is open: the guide steps aside until it closes
    const helpOpen = useSyncExternalStore(onHelpToggle, () => document.body.hasAttribute("data-help-open"), () => false);

    const results = (step.checks ?? []).map((c) => c.ok(live));
    const done = step.check ? step.check(live) : step.checks ? results.every((r) => r === true) : false;
    // a step the user has already been past: they may walk back and forth freely
    const revisiting = idx < state.maxStep;
    const canNext = !isTask || done || confirmed || revisiting;

    // tell the page which step the guide is on (Agent studio opens the matching card)
    useEffect(() => {
        setGuideStep(step.id);
    }, [step.id]);

    // phones: the guide docks at the bottom, so the page gets room to scroll its content above it
    useEffect(() => {
        if (minimised || step.modal) return;
        document.body.classList.add("sp-guide-open");
        return () => document.body.classList.remove("sp-guide-open");
    }, [minimised, step.modal]);
    useEffect(() => () => setGuideStep(null), []);
    useEffect(() => {
        const onFinished = () => {
            if (step.id === "deploy" && done) go(idx + 1);
        };
        window.addEventListener("sp:agent-finished", onFinished);
        return () => window.removeEventListener("sp:agent-finished", onFinished);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [step.id, done, idx]);

    // Move on by itself only when the step gets completed while the user is on it. Arriving on a step
    // that is already done (Back, or Next into finished work) must leave them there.
    const complete = (!!(step.check || step.checks) && !step.manualNext && done) || (!!step.confirms && confirmed);
    const seen = useRef({ id: "", complete: false });
    useEffect(() => {
        if (isTask && !ready) return; // real progress not read yet
        const before = seen.current;
        seen.current = { id: step.id, complete };
        if (before.id !== step.id || before.complete || !complete || revisiting) return;
        const t = setTimeout(() => go(idx + 1), 1400);
        return () => clearTimeout(t);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [step.id, complete, ready]);

    // keep the user on the page the current step is about
    const target = step.href + (step.hash ? `#${step.hash}` : "");
    // every time the step changes (Next or Back) the page follows, even when the user had wandered to another page meanwhile
    useEffect(() => {
        if (pathname !== step.href) router.push(target);
        else if (step.hash && window.location.hash !== `#${step.hash}`) {
            window.location.hash = step.hash;
        }
        setMinimised(false);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [step.id, target]);
    useEffect(() => {
        // a locked page typed into the address bar → back to the current step
        if (![...unlocked].some((u) => pathMatches(pathname, u))) router.replace(target);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [pathname]);

    const go = (i: number, opts?: { viaSheet?: boolean }) => {
        const vs = opts?.viaSheet ?? !!flags.leadsViaSheet;
        let n = Math.max(0, Math.min(steps.length - 1, i));
        // walk past the steps of the leads option that was not chosen, in the direction we are moving
        const dir = n >= state.step ? 1 : -1;
        while (hiddenStep(steps[n].id, vs) && n + dir >= 0 && n + dir < steps.length) n += dir;
        const next = { ...state, step: n, maxStep: Math.max(state.maxStep, n) };
        setState(next);
        save({ stepId: steps[n].id, maxStepId: steps[next.maxStep].id });
    };
    // a press the step asked for (e.g. "Open the sheet") moves the guide on to the next step
    const goRef = useRef(go);
    goRef.current = go;
    useEffect(() => {
        const did = (e: Event) => {
            if ((e as CustomEvent).detail !== step.id) return;
            const to = step.didTo ? steps.findIndex((x) => x.id === step.didTo) : -1;
            goRef.current(to > idx ? to : idx + 1);
        };
        const undid = (e: Event) => {
            const d = (e as CustomEvent).detail as { from?: string; to?: string } | undefined;
            if (d?.from !== step.id) return;
            const to = steps.findIndex((x) => x.id === d.to);
            if (to >= 0 && to < idx) goRef.current(to);
        };
        window.addEventListener("sp:guide-did", did);
        window.addEventListener("sp:guide-undid", undid);
        return () => {
            window.removeEventListener("sp:guide-did", did);
            window.removeEventListener("sp:guide-undid", undid);
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [step.id, idx]);
    const finish = (status: "done" | "skipped") => {
        setState({ ...state, active: false });
        toast(status === "done" ? "Setup complete" : "Tutorial skipped", { description: "Every page is unlocked now." });
        void save({ status, stepId: step.id });
    };

    const tourSteps = steps.filter((s) => !s.modal && !hiddenStep(s.id, !!flags.leadsViaSheet));
    // the numbers in the titles follow the steps that are actually shown
    const shownTitle = (s: Step) => {
        if (!/^\d+\. /.test(s.title)) return s.title;
        const n = steps.filter((x) => /^\d+\. /.test(x.title) && !hiddenStep(x.id, !!flags.leadsViaSheet)).indexOf(s) + 1;
        return n > 0 ? s.title.replace(/^\d+/, String(n)) : s.title;
    };
    const pos = tourSteps.indexOf(step) + 1;
    const pct = Math.round((Math.max(0, pos) / tourSteps.length) * 100);

    if (step.modal) {
        const welcome = step.id === "welcome";
        return (
            <div className="fixed inset-0 z-[300] flex items-center justify-center p-4" style={{ background: "rgb(var(--canvas) / 0.72)", backdropFilter: "blur(6px)" }}>
                <div className="glass w-full max-w-[520px] rounded-3xl p-7" style={{ boxShadow: "0 30px 80px rgba(0,0,0,0.55), inset 0 0 0 1px rgba(167,139,250,0.25)" }}>
                    <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-2xl" style={{ background: "#1D5BD6" }}>
                        {welcome ? <Sparkles size={22} className="text-fg" /> : <PartyPopper size={22} className="text-fg" />}
                    </div>
                    <h2 className="text-[22px] font-semibold tracking-[-0.02em] text-fg">
                        {welcome && state.name ? `Welcome, ${state.name.split(" ")[0]}!` : shownTitle(step)}
                    </h2>
                    {step.lines.map((l) => (
                        <p key={l} className="mt-2 text-[14px] leading-relaxed" style={{ color: "var(--text-2)" }}>
                            {l}
                        </p>
                    ))}
                    {welcome && (
                        <ol className="mt-5 space-y-2">
                            {[
                                ["Quick tour", "what every page is for", "2 min"],
                                [`Connect ${STACKS[stack].name}`, "accounts, numbers and keys", "6 min"],
                                ["Build your agent", "from a ready template, then a test call", "5 min"],
                                ["Launch a campaign", "upload leads and start calling", "2 min"],
                            ].map(([t, d, m], i) => (
                                <li key={t} className="glass-inset flex items-center gap-3 rounded-xl px-3.5 py-2.5">
                                    <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[11.5px] font-bold text-fg" style={{ background: "rgba(139,92,246,0.35)" }}>
                                        {i + 1}
                                    </span>
                                    <span className="flex-1 text-[13px] text-fg">
                                        <b className="font-semibold">{t}</b> <span style={{ color: "var(--text-3, rgb(var(--tint) / 0.5))" }}>— {d}</span>
                                    </span>
                                    <span className="text-[11.5px] text-fg-3">{m}</span>
                                </li>
                            ))}
                        </ol>
                    )}
                    <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
                        {welcome ? (
                            <>
                                <button type="button" onClick={() => finish("skipped")} className="text-[12.5px] font-medium text-fg-3 hover:text-fg">
                                    Skip tutorial — I'll explore on my own
                                </button>
                                <button type="button" onClick={() => go(idx + 1)} className="sp-btn sp-btn-primary">
                                    Start the guided setup <ArrowRight size={15} />
                                </button>
                            </>
                        ) : (
                            <>
                                <button type="button" onClick={() => go(idx - 1)} className="sp-btn sp-btn-ghost">
                                    <ArrowLeft size={15} /> Back
                                </button>
                                <button type="button" onClick={() => finish("done")} className="sp-btn sp-btn-primary">
                                    <Check size={15} /> Finish
                                </button>
                            </>
                        )}
                    </div>
                </div>
            </div>
        );
    }

    const phaseColor = step.phase === "Tour" ? "#3B82F6" : step.phase === "Setup" ? "#8B5CF6" : "#10B981";

    return (
        <>
        {!minimised && !askSkip && !helpOpen ? <Spotlight id={step.id} tour={step.phase === "Tour"} nav={step.nav} onRects={setSpot} /> : <SpotReset onReset={() => setSpot([])} />}
        <div
            ref={panel.ref}
            className={`fixed bottom-4 left-4 right-4 z-[300] sm:bottom-auto sm:left-auto sm:right-6 sm:top-[76px] sm:w-[380px] ${helpOpen ? "!hidden" : ""}`}
            role="dialog"
            aria-label="Voice guide"
            style={{ filter: "drop-shadow(0 24px 50px rgba(0,0,0,0.55))", ...panel.style }}
        >
            <div className="glass overflow-hidden rounded-2xl" style={{ boxShadow: "inset 0 0 0 1px rgba(167,139,250,0.3)", background: "rgb(var(--surface) / 0.96)" }}>
                {/* header: drag it to move the guide */}
                <div
                    className={`flex select-none items-center gap-2.5 border-b px-4 py-3 ${panel.dragging ? "sm:cursor-grabbing" : "sm:cursor-grab"}`}
                    style={{ borderColor: "var(--line)", touchAction: "none" }}
                    onPointerDown={panel.onPointerDown}
                    onDoubleClick={panel.reset}
                    title="Drag to move. Double-click to put it back."
                >
                    <span className="hidden h-8 w-8 shrink-0 items-center justify-center rounded-full min-[400px]:flex" style={{ background: "#1D5BD6" }}>
                        <Sparkles size={15} className="text-fg" />
                    </span>
                    <div className="min-w-0 flex-1 leading-tight">
                        <p className="text-[12.5px] font-semibold text-fg">Voice guide</p>
                        <p className="text-[11px]" style={{ color: phaseColor }}>
                            {step.phase} · step {pos} of {tourSteps.length}
                        </p>
                    </div>
                    <button
                        type="button"
                        onClick={() => openHelp({ tab: "chat" })}
                        className="flex h-7 items-center gap-1 rounded-md px-2 text-[11.5px] font-semibold text-violet2 hover:bg-tint/[0.06]"
                        title="Ask ScalePods AI"
                    >
                        <Sparkles size={13} /> <span className="hidden min-[440px]:inline">Ask ScalePods AI</span><span className="min-[440px]:hidden">Ask AI</span>
                    </button>
                    <button type="button" onClick={() => setMinimised((m) => !m)} aria-label={minimised ? "Expand guide" : "Minimise guide"} className="flex h-7 w-7 items-center justify-center rounded-md text-fg-3 hover:bg-tint/[0.06] hover:text-fg">
                        {minimised ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
                    </button>
                    <button type="button" onClick={() => setAskSkip(true)} aria-label="Skip tutorial" title="Skip tutorial" className="flex h-7 w-7 items-center justify-center rounded-md text-fg-3 hover:bg-tint/[0.06] hover:text-fg">
                        <X size={15} />
                    </button>
                </div>
                <div className="h-1 bg-tint/[0.06]">
                    <div className="h-full transition-all duration-500" style={{ width: `${pct}%`, background: "rgb(var(--brand))" }} />
                </div>

                {!minimised && (
                    <div className="max-h-[32dvh] overflow-y-auto overscroll-contain px-4 pb-4 pt-3.5 sm:max-h-[max(180px,min(60dvh,calc(100dvh-290px)))]">
                        {askSkip ? (
                            <div className="py-1">
                                <p className="text-[14px] font-semibold text-fg">Skip the tutorial?</p>
                                <p className="mt-1 text-[13px] leading-relaxed" style={{ color: "var(--text-2)" }}>
                                    Every page unlocks and the guide won't show again. You can still set everything up on your own from Agent studio.
                                </p>
                                <div className="mt-4 flex justify-end gap-2">
                                    <button type="button" onClick={() => setAskSkip(false)} className="sp-btn sp-btn-ghost sp-btn-sm">
                                        Keep going
                                    </button>
                                    <button type="button" onClick={() => finish("skipped")} className="sp-btn sp-btn-danger sp-btn-sm">
                                        Yes, skip tutorial
                                    </button>
                                </div>
                            </div>
                        ) : (
                            <>
                                <p className="text-[15px] font-semibold tracking-[-0.01em] text-fg">{shownTitle(step)}</p>
                                <div className="mt-2.5 space-y-2">
                                    {step.lines.map((l) => (
                                        <div key={l} className="rounded-2xl rounded-tl-md px-3.5 py-2.5 text-[13px] leading-relaxed text-fg" style={{ background: "rgba(139,92,246,0.10)", border: "1px solid rgba(139,92,246,0.18)" }}>
                                            {l}
                                        </div>
                                    ))}
                                </div>
                                {step.links && (
                                    <div className="mt-3 flex flex-wrap gap-2">
                                        {step.links.map((k) => (
                                            <a key={k.href} href={k.href} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-[12px] font-semibold text-violet2 hover:bg-tint/[0.06]" style={{ border: "1px solid rgba(167,139,250,0.3)" }}>
                                                {k.label} <ExternalLink size={12} />
                                            </a>
                                        ))}
                                    </div>
                                )}
                                {step.id === "number" && stack === "twilio_vapi" && !done && <NumberHelper live={live} />}
                                {step.support && (
                                    <div className="mt-3 rounded-xl px-3.5 py-3" style={{ background: "rgba(56,189,248,0.10)", border: "1px solid rgba(56,189,248,0.45)", boxShadow: "0 0 18px rgba(56,189,248,0.12)" }}>
                                        <p className="text-[12.5px] font-bold text-success">{step.support.title}</p>
                                        <p className="mt-1 text-[12.5px] leading-relaxed text-fg">{step.support.body}</p>
                                        <button
                                            type="button"
                                            onClick={() =>
                                                openHelp({
                                                    tab: "ticket",
                                                    subject: step.support!.subject,
                                                    category: step.support!.category,
                                                    message: step.support!.message ?? "Country you need a number in:\nNumber type (local / mobile / toll-free):\nBusiness or individual:\nAnything else we should know:",
                                                })
                                            }
                                            className="mt-2 inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-[12px] font-semibold text-white"
                                            style={{ background: "#1D5BD6" }}
                                        >
                                            <LifeBuoy size={13} /> Ask ScalePods to help
                                        </button>
                                    </div>
                                )}
                                {step.choices && (
                                    <div className="mt-3 grid gap-2" role="group" aria-label="How to add your leads">
                                        {step.choices.map((c) => (
                                            <button
                                                key={c.to}
                                                type="button"
                                                onClick={() => {
                                                    const viaSheet = c.to === "leads-upload";
                                                    patchFlags({ leadsViaSheet: viaSheet });
                                                    go(steps.findIndex((x) => x.id === c.to), { viaSheet });
                                                }}
                                                className="rounded-xl border border-brand/40 bg-brand/10 p-3 text-left transition-colors hover:bg-brand/15"
                                            >
                                                <span className="block text-[13px] font-semibold text-fg">{c.label}</span>
                                                <span className="block text-[12px] text-fg-3">{c.hint}</span>
                                            </button>
                                        ))}
                                    </div>
                                )}
                                {step.callout && (
                                    <div className="mt-3 rounded-xl px-3.5 py-3" style={{ background: "rgba(245,158,11,0.10)", border: "1px solid rgba(245,158,11,0.45)", boxShadow: "0 0 18px rgba(245,158,11,0.12)" }}>
                                        <p className="text-[12.5px] font-bold text-warning">⚡ {step.callout.title}</p>
                                        <p className="mt-1 text-[12.5px] leading-relaxed text-fg">{step.callout.body}</p>
                                    </div>
                                )}
                                {isTask && (
                                    <div className="mt-3 space-y-2">
                                        {(step.checks ?? []).map((c, i) => {
                                            const r = results[i];
                                            if (r === null && ready) return null; // not detectable: the confirm box below is enough
                                            return (
                                                <div key={c.label} className="glass-inset flex items-center gap-2 rounded-xl px-3 py-2 text-[12.5px]">
                                                    {r === true ? <CheckCircle2 size={15} className="text-success" /> : !ready || checking ? <Loader2 size={15} className="animate-spin text-fg-3" /> : <Circle size={15} className="text-fg-4" />}
                                                    <span className={r === true ? "font-semibold text-success" : "text-fg-2"}>
                                                        {c.label}
                                                        {r === false && " — not yet"}
                                                    </span>
                                                </div>
                                            );
                                        })}
                                        {step.check && step.checkLabel && (
                                            <div className="glass-inset flex items-center gap-2 rounded-xl px-3 py-2 text-[12.5px]">
                                                {done ? <CheckCircle2 size={15} className="text-success" /> : !ready || checking ? <Loader2 size={15} className="animate-spin text-fg-3" /> : <Circle size={15} className="text-fg-4" />}
                                                <span className={done ? "font-semibold text-success" : "text-fg-2"}>{done ? step.checkLabel : `Waiting: ${step.checkLabel.toLowerCase()}`}</span>
                                            </div>
                                        )}
                                        {!done &&
                                            confirms.map((c) => {
                                                const auto = !!("auto" in c && c.auto?.(live));
                                                const on = isTicked(c);
                                                return (
                                                    <div key={c.flag} className="glass-inset rounded-xl px-3 py-2.5" style={on ? { boxShadow: "inset 0 0 0 1px rgba(52,211,153,0.45)" } : undefined}>
                                                        <Checkbox checked={on} disabled={auto} onChange={(v) => patchFlags({ [c.flag]: v } as Partial<SetupFlags>)} label={c.label} />
                                                    </div>
                                                );
                                            })}
                                    </div>
                                )}
                                <div className="mt-4 flex items-center gap-2">
                                    {idx > 1 && (
                                        <button type="button" onClick={() => go(idx - 1)} className="sp-btn sp-btn-ghost sp-btn-sm">
                                            <ArrowLeft size={14} /> Back
                                        </button>
                                    )}
                                    <div className="flex-1" />
                                    {step.optional && (!canNext || (!!step.skipTo && !done)) && (
                                        <button type="button" onClick={() => go(step.skipTo ? Math.max(idx + 1, steps.findIndex((x) => x.id === step.skipTo)) : idx + 1)} className="text-[12px] font-medium text-fg-3 hover:text-fg">
                                            Skip this step
                                        </button>
                                    )}
                                    <button
                                        type="button"
                                        disabled={!canNext}
                                        onClick={() => go(step.nextWhenDone && done ? Math.max(idx + 1, steps.findIndex((x) => x.id === step.nextWhenDone)) : idx + 1)}
                                        title={canNext ? undefined : "Finish this step first"}
                                        className="sp-btn sp-btn-primary sp-btn-sm disabled:cursor-not-allowed disabled:opacity-40"
                                    >
                                        Next <ArrowRight size={14} />
                                    </button>
                                </div>
                                <p className="mt-2 flex items-center justify-between text-[11px] text-fg-3">
                                    <button type="button" className="font-semibold text-violet2 hover:underline" onClick={() => openHelp({ tab: "ticket", subject: `Stuck on setup: ${step.title}` })}>
                                        Stuck? Contact support
                                    </button>
                                    {!canNext && <span>Next unlocks when this step is done.</span>}
                                </p>
                            </>
                        )}
                    </div>
                )}
            </div>
        </div>
        </>
    );
}

/**
 * Greys out the page except the area(s) the current step is about — every element marked
 * data-guide="<step id>" (space-separated ids allowed). Clicks outside those areas are blocked;
 * the guide, the Help widget, dialogs, dropdowns and toasts stay usable. Scrolling still works.
 * No marked element on screen → no overlay.
 */
type Rect = { x: number; y: number; w: number; h: number };

function SpotReset({ onReset }: { onReset: () => void }) {
    useEffect(() => {
        onReset();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);
    return null;
}

const overlapArea = (a: Rect, b: Rect) => Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));

/**
 * The guide panel: starts docked top-right, can be dragged anywhere by its header (desktop),
 * and slides out of the way by itself when it would cover the highlighted area of the step.
 * The position lives only in memory for this visit (nothing is stored in the browser).
 */
function useMovablePanel(spot: Rect[], stepId: string) {
    const ref = useRef<HTMLDivElement>(null);
    const [pos, setPos] = useState<{ x: number; y: number } | null>(null); // null = docked top-right
    const [dragging, setDragging] = useState(false);
    const drag = useRef<{ dx: number; dy: number } | null>(null);
    const moved = useRef(false); // the user placed it themselves
    const desktop = () => typeof window !== "undefined" && window.innerWidth >= 640;

    const clamp = (x: number, y: number) => {
        const r = ref.current?.getBoundingClientRect();
        const w = r?.width ?? 380;
        const h = r?.height ?? 200;
        // the whole panel stays on screen, so its buttons can always be reached
        return { x: Math.min(Math.max(8, x), window.innerWidth - w - 8), y: Math.min(Math.max(8, y), Math.max(8, window.innerHeight - h - 8)) };
    };

    const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
        if (!desktop() || (e.target as Element).closest("button, a, input, label")) return;
        const r = ref.current?.getBoundingClientRect();
        if (!r) return;
        drag.current = { dx: e.clientX - r.left, dy: e.clientY - r.top };
        setDragging(true);
        const move = (ev: PointerEvent) => {
            if (drag.current) setPos(clamp(ev.clientX - drag.current.dx, ev.clientY - drag.current.dy));
        };
        const up = () => {
            drag.current = null;
            moved.current = true;
            setDragging(false);
            window.removeEventListener("pointermove", move);
            window.removeEventListener("pointerup", up);
        };
        window.addEventListener("pointermove", move);
        window.addEventListener("pointerup", up);
        e.preventDefault();
    };
    const reset = () => {
        moved.current = false;
        setPos(null);
    };

    // keep it on screen when the window is resized
    useEffect(() => {
        const onResize = () => (desktop() ? setPos((p) => (p ? clamp(p.x, p.y) : p)) : setPos(null));
        window.addEventListener("resize", onResize);
        return () => window.removeEventListener("resize", onResize);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);
    // the panel grows and shrinks (skip question, help text): pull it back up if it would run off the bottom
    useEffect(() => {
        const el = ref.current;
        if (!el || typeof ResizeObserver === "undefined") return;
        const ro = new ResizeObserver(() => {
            if (!desktop()) return;
            setPos((p) => {
                if (!p) return p;
                const n = clamp(p.x, p.y);
                return n.x === p.x && n.y === p.y ? p : n;
            });
        });
        ro.observe(el);
        return () => ro.disconnect();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    });
    // a new step: back to the docked spot unless the user placed it
    useEffect(() => {
        if (!moved.current) setPos(null);
    }, [stepId]);

    // move out of the way of the highlighted area
    useEffect(() => {
        if (!desktop() || drag.current || !spot.length) return;
        const el = ref.current?.getBoundingClientRect();
        if (!el) return;
        const W = window.innerWidth;
        const H = window.innerHeight;
        const w = el.width;
        const h = el.height;
        const view: Rect = { x: 0, y: 0, w: W, h: H };
        const visible = spot.filter((r) => overlapArea(r, view) > 0);
        const cover = (x: number, y: number) => visible.reduce((n, r) => n + overlapArea({ x: x - 12, y: y - 12, w: w + 24, h: h + 24 }, r), 0);
        const docked = { x: W - w - 24, y: 76 };
        const here = pos ?? docked;
        if (cover(here.x, here.y) === 0) {
            // the docked spot is free again: go back there (only if the user hasn't placed it)
            if (pos && !moved.current && cover(docked.x, docked.y) === 0) setPos(null);
            return;
        }
        const candidates = [
            docked,
            { x: W - w - 24, y: H - h - 24 },
            { x: 12, y: H - h - 24 },
            { x: 12, y: 76 },
            ...visible.flatMap((r) => [
                { x: r.x + r.w + 16, y: Math.max(76, r.y) },
                { x: r.x - w - 16, y: Math.max(76, r.y) },
                { x: W - w - 24, y: r.y + r.h + 16 },
                { x: W - w - 24, y: r.y - h - 16 },
            ]),
        ]
            .map((c) => clamp(c.x, c.y))
            .filter((c) => c.y + Math.min(h, 160) <= H);
        let best = candidates[0] ?? docked;
        let bestCover = Infinity;
        for (const c of candidates) {
            const v = cover(c.x, c.y);
            if (v < bestCover) [best, bestCover] = [c, v];
            if (v === 0) break;
        }
        if (bestCover < cover(here.x, here.y)) setPos(best);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [spot]);

    const style: CSSProperties = pos ? { left: pos.x, top: pos.y, right: "auto", bottom: "auto", transition: dragging ? "none" : "left 260ms ease, top 260ms ease" } : {};
    return { ref, style, dragging, onPointerDown, reset };
}

function Spotlight({ id, tour, nav, onRects }: { id: string; tour?: boolean; nav?: string; onRects?: (r: Rect[]) => void }) {
    const [rects, setRects] = useState<Rect[]>([]);
    useEffect(() => {
        // tour steps: the whole page content stays visible, plus the page's link in the sidebar
        const sel = tour ? `[data-guide~="${id}"], main${nav ? `, aside a[href="${nav}"]` : ""}` : `[data-guide~="${id}"]`;
        let raf = 0;
        let last = "";
        let lastToast = 0;
        // bring the highlighted part into view once; on small screens it is often below the fold
        // twice: right away, and again once late content (numbers, countries) has pushed things around
        const reveals = tour ? [] : [performance.now() + 450, performance.now() + 1700];
        const tick = () => {
            const mainEl = document.querySelector("main");
            const main = mainEl?.getBoundingClientRect();
            const found = Array.from(document.querySelectorAll<HTMLElement>(sel))
                .map((e) => ({ e, r: e.getBoundingClientRect() }))
                .filter(({ r }) => r.width > 0 && r.height > 0);
            if (reveals.length && found.length && performance.now() > reveals[0]) {
                reveals.shift();
                const { e, r } = found[0];
                e.style.scrollMarginTop = "76px"; // clear of the sticky header
                const phone = window.innerWidth < 640;
                // short laptop screens: lift a low target to the top so the guide can sit underneath it
                const short = !phone && window.innerHeight < 760 && r.bottom > window.innerHeight * 0.5;
                const top = main?.top ?? 0;
                const cutOff = r.bottom > window.innerHeight * (phone ? 0.5 : 1) && r.top > top + 40;
                if (mainEl?.contains(e) && (short || r.top < top || cutOff)) {
                    e.scrollIntoView({ behavior: "smooth", block: phone || short || r.height > window.innerHeight * 0.6 ? "start" : "center" });
                }
            }
            const holes = found
                .map(({ e, r }) => {
                    if (e === mainEl) return { e, rect: { x: r.left, y: r.top, w: r.width, h: r.height } };
                    // keep holes for page content inside the scrolling area (not over the header)
                    const inside = main && mainEl?.contains(e);
                    const top = inside ? Math.max(r.top, main.top) : r.top;
                    const bottom = inside ? Math.min(r.bottom, main.bottom) : r.bottom;
                    return { e, rect: { x: r.left - 6, y: top - 6, w: r.width + 12, h: bottom - top + 12 } };
                })
                .filter(({ rect }) => rect.h > 12);
            const rs = holes.map((f) => f.rect);
            const key = rs.map((r) => `${r.x | 0},${r.y | 0},${r.w | 0},${r.h | 0}`).join(";");
            if (key !== last) {
                last = key;
                setRects(rs);
                // the guide panel only steps aside for the specific highlighted parts, not the whole page
                onRects?.(holes.filter((f) => f.e !== mainEl).map((f) => f.rect));
            }
            raf = requestAnimationFrame(tick);
        };
        tick();
        const base = `[data-guide-allow], [role="dialog"], [role="listbox"], [role="menu"], [data-radix-popper-content-wrapper]`;
        // Tour steps only show things: nothing on the page or in the sidebar can be pressed, so the tour
        // can't be pulled off course. Setup steps keep their highlighted area usable.
        const allowed = tour ? base : `${sel}, ${base}`;
        const OPEN_POPUP = '[data-radix-popper-content-wrapper], [role="listbox"], [role="menu"]';
        let dismissing = false;
        const block = (e: Event) => {
            // Only real presses are blocked. Clicks made by code (file downloads, "choose file") must go through.
            if (!e.isTrusted) return;
            const t = e.target;
            if (!(t instanceof Element) || !document.querySelector(sel) || t.closest(allowed)) return;
            // keyboard: Enter / Space on a link or button outside the allowed area does nothing
            if (e instanceof KeyboardEvent) {
                if ((e.key === "Enter" || e.key === " ") && t.closest("a, button, [role='button'], [role='tab'], summary")) {
                    e.preventDefault();
                    e.stopPropagation();
                }
                return;
            }
            // a dropdown is open: let this press reach it so it closes, then swallow the click quietly
            if (e.type === "pointerdown" && document.querySelector(OPEN_POPUP)) {
                dismissing = true;
                return;
            }
            if (dismissing) {
                if (e.type === "mousedown") return;
                dismissing = false;
                e.preventDefault();
                e.stopPropagation();
                return;
            }
            e.preventDefault();
            e.stopPropagation();
            if (e.type === "click" && Date.now() - lastToast > 4000) {
                lastToast = Date.now();
                toast(tour ? "Just look around for now" : "Finish this step first", {
                    description: tour ? "This page is view-only during the tour. Press Next in the guide to go on." :"Use the highlighted area. Minimise the guide (the arrow at its top) to use the rest of the page.",
                    tone: "info",
                });
            }
        };
        const evts = ["pointerdown", "mousedown", "click", "keydown"];
        evts.forEach((ev) => document.addEventListener(ev, block, true));
        return () => {
            cancelAnimationFrame(raf);
            evts.forEach((ev) => document.removeEventListener(ev, block, true));
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [id, tour, nav]);

    if (!rects.length) return null;
    return (
        <svg className="pointer-events-none fixed inset-0 z-[240] h-full w-full" aria-hidden="true">
            <defs>
                <mask id="sp-spotlight">
                    <rect width="100%" height="100%" fill="white" />
                    {rects.map((r, i) => (
                        <rect key={i} x={r.x} y={r.y} width={r.w} height={r.h} rx={20} fill="black" />
                    ))}
                </mask>
            </defs>
            <rect width="100%" height="100%" fill="rgb(var(--canvas) / 0.72)" mask="url(#sp-spotlight)" />
            {rects.map((r, i) => (
                <rect key={i} x={r.x} y={r.y} width={r.w} height={r.h} rx={20} fill="none" stroke="#8B5CF6" strokeOpacity={0.85} strokeWidth={2} className="animate-pulse" />
            ))}
        </svg>
    );
}

/** Number step: numbers already on the Twilio account can be connected to Vapi right from the guide. */
function NumberHelper({ live }: { live: Live }) {
    const [busy, setBusy] = useState<string | null>(null);
    const connectNumber = async (n: string) => {
        setBusy(n);
        try {
            const r = await fetch("/api/voice/vapi/phone-numbers", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ number: n, name: "ScalePods line" }) });
            const d = await r.json().catch(() => ({}));
            if (!r.ok) throw new Error(d.error || "Could not connect the number");
            toast("Number connected to Vapi", { description: n });
            window.dispatchEvent(new Event("sp:server-creds")); // re-check setup now
        } catch (e) {
            toast("Could not connect", { description: (e as Error).message, tone: "error" });
        } finally {
            setBusy(null);
        }
    };
    if (!live.twilioNumbers && !live.approvedBundles && !live.pendingBundles) return null;
    return (
        <div className="mt-3 space-y-2">
            {live.notInVapi.length > 0 && (
                <div className="glass-inset rounded-xl px-3 py-2.5">
                    <p className="text-[12px] font-semibold text-fg">You already have {live.twilioNumbers} number{live.twilioNumbers === 1 ? "" : "s"} on Twilio</p>
                    <div className="mt-2 flex flex-wrap gap-1.5">
                        {live.notInVapi.slice(0, 6).map((n) => (
                            <button key={n} type="button" disabled={!!busy} onClick={() => connectNumber(n)} className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 font-mono text-[11.5px] font-semibold text-violet2 hover:bg-tint/[0.06] disabled:opacity-50" style={{ border: "1px solid rgba(167,139,250,0.35)" }}>
                                {busy === n ? <Loader2 size={12} className="animate-spin" /> : null} Connect {n}
                            </button>
                        ))}
                    </div>
                </div>
            )}
            {(live.approvedBundles > 0 || live.pendingBundles > 0) && (
                <p className="text-[11.5px] text-fg-3">
                    Compliance bundles: {live.approvedBundles} approved{live.pendingBundles ? `, ${live.pendingBundles} in review` : ""}. Approved bundles appear in the buy dialog.
                </p>
            )}
        </div>
    );
}

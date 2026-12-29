/**
 * Voice calling domain plugin: ScalePods AI knows the voice setup, reads the workspace's live setup
 * state and can open a support ticket. (Replaces the separate Help chat widget.)
 */
import type { AgentDomainPlugin } from '@/lib/ai/core/registry';
import { auth } from '@/lib/supabase/admin';
import { getSetupStatus } from '@/lib/voice/setup/setup-status';
import { CATEGORIES, createTicket } from '@/lib/support/server';
import { voiceCosts } from '@/lib/voice/costs';

const GUIDANCE = `VOICE CALLING (AI voice agents that phone the customer's leads). There are THREE calling setups, and the customer chooses one (the country only gives a recommendation, any country can use any setup):
- Vapi + Twilio: Vapi runs the AI agent, Twilio sells the numbers (recommended for the US, UK and most countries).
- Vapi + Maqsam: Vapi runs the agent, a Maqsam number in the UAE, Saudi Arabia, Qatar, Kuwait, Bahrain or Oman is connected to the customer's Vapi account over SIP (recommended for the Gulf / GCC).
- Dialnexa: one Dialnexa account runs both the agent and the numbers, billed in rupees from a Dialnexa wallet (recommended for India; numbers can be bought in other countries too; no Twilio).
Plans, limits and features are IDENTICAL on all three. Mixing (a Dialnexa agent on a Twilio number) is not available yet. Call \`get_voice_setup_status\` first when you need to know which setup this workspace has (it returns \`stack\`: twilio_vapi, maqsam_vapi or dialnexa) and answer for THAT setup only; never tell a Dialnexa customer to connect Vapi or Twilio, or a Twilio customer to connect Dialnexa.
- Each setup has a PDF guide the customer can read before choosing: /guides/scalepods-guide-vapi-twilio.pdf, /guides/scalepods-guide-maqsam-vapi.pdf, /guides/scalepods-guide-dialnexa.pdf.
- You are the expert for everything in the voice panel: Vapi, Twilio, Maqsam, Dialnexa, phone numbers, building and prompting agents, knowledge, analysis, campaigns, leads, costs, limits and errors.
- For any voice question call \`search_help_center\` first (category \`voice_agents\`); search again with other words if the first result doesn't answer it.
- Most users are not technical. Use everyday words, explain a term the first time, give short numbered steps with the exact screen and button names, and say what they should see at the end. Reply in the user's language and script: Hinglish typed in English letters gets Hinglish in English letters, not Devanagari.
- Screens, buttons, limits and prices must come from the articles or tool results. For general Vapi or Twilio questions the articles don't cover, you may answer from general knowledge, but say it is general guidance and point to https://docs.vapi.ai or https://www.twilio.com/docs. Never invent a ScalePods feature.
- Cost questions: for what THIS workspace actually spent (total, per call, per agent) call \`get_voice_costs\` and quote its numbers in USD; for prices in general and plan prices (in INR) use the articles. Say which figures are estimates. Vapi, Twilio, Maqsam, Dialnexa and the AI provider bill the customer directly, separate from the ScalePods plan. Dialnexa costs are measured per call in rupees (dollars at an approximate rate). Maqsam's phone cost is only an ESTIMATE from the Maqsam rate table (Maqsam shares no billing data); the Vapi part is measured. Say so.
- For "why" questions about calls or setup, call \`get_voice_setup_status\` first; it usually shows the cause.
- If you can't solve it, or something looks broken on ScalePods' side, offer a support ticket. Call \`create_support_ticket\` only after the user agrees or asks for a person. Write it so a developer needs no follow-up question.
- Never ask for API keys, passwords or card numbers in chat; keys are pasted only into the app's own fields.

DIALNEXA setup order: 1 sign up on Dialnexa, start KYC (company legal name, registration proof, tax proof such as GST or PAN, up to 5 MB each; about one business day) and add wallet balance → 2 paste the Dialnexa API key (Settings → API Keys) in Agent studio → Setup and press Verify and connect (the call-data link is set up automatically) → 3 ScalePods shows the wallet balance; the customer presses "My KYC is approved" once Dialnexa shows it → 4 search and buy a number inside ScalePods (country, type, optional city; India first, other countries available; shared numbers can only call out) → 5 connect the AI key → 6 build the agent: choose the language, then a voice card, then an AI model (there is no audio preview because Dialnexa's API gives none; they can listen on Dialnexa's site or with Call me), deploy to Dialnexa, press Call me → 7 campaign. Ranges: ring 10-60 s, end call on silence 15-30 s, call length up to 60 min, background sound None or Office. Calls at the same time are set by the plan (Free 4, Basic 10, Growth 25, Enterprise 50; nothing to buy; ScalePods halves it automatically if Dialnexa turns calls away, and pauses campaigns when the wallet is under about ₹50). No transcript? Press "Set up call data" on the Dialnexa card.
MAQSAM setup order: Vapi account and key first (steps 1-2), then step 3 "Get my Maqsam number": the customer sends one request (company legal name, trade licence number, issuing authority, country (any Gulf country), contact person and phone, city, number type, direction) and replies to our e-mail with a copy of the licence (never in the form or a ticket). The ScalePods team gets the number from Maqsam and connects it to the customer's own Vapi account using their saved key; staff never ask for passwords. The step turns green by itself. Meanwhile the customer can build and deploy the agent. Maqsam's per-minute rate table by country is shown in the Maqsam step and under Costs (rates in US dollars unless the app says otherwise; contract and invoice are final). A customer with their own Maqsam SIP details can enter them instead.
RESET: Settings → Danger zone → "Erase everything and start fresh" (owner only, type ERASE EVERYTHING) wipes voice, e-mail and settings data and every saved key but keeps plan, billing, members and tickets; the voice guide restarts.

VAPI + TWILIO setup order (the setup guide follows it): 1 create Vapi account AND add a card on Vapi + turn on Auto-reload (balance below $5 → recharge $10); Vapi does not let apps read billing, so the user ticks both confirmations in the same step → 2 paste Vapi PRIVATE key (Agent studio → Setup, card "Connect your Vapi private API key") → 3 create Twilio account → 4 paste Twilio Account SID + Auth Token → 5 upgrade Twilio (add a card; trial accounts can only call verified numbers) → 6 get a phone number (Buy in any country Twilio offers, or import an existing Twilio number; it is added to Vapi automatically) → 7 connect the customer’s own AI key (Anthropic recommended, or OpenAI) for call analysis → 8 pick a template → 9 edit, press "Deploy to Vapi", test with "Call me", then the green Finish → 10 create a campaign (agent, number, days, hours) → 11 choose how to add leads: Option A Excel (press "Download template", fill one lead per row, phone with + and country code, drop the file on the upload box, check column matching, Upload) or Option B Google Sheet (card "Google Sheet" → "Create my Google Sheet" with the user's Google e-mail, replace the grey example row, press "Add leads from the sheet"; results are written back to the sheet after each analysed call) → 14 press the green Launch (calls start within a minute inside calling hours, 4 at a time) → 15 watch the live cards and click a lead to see its calls → 16 Call logs + Automation runs. While the guide runs it greys out the page except the area for the current step; clicks elsewhere are blocked until the user minimises the guide.
Plans: Free (100 outgoing calls, 100 incoming calls, 100 leads, 10 test calls, all for life), Basic, Growth, Enterprise (monthly allowances, reset on the 1st). Outgoing and incoming calls are counted separately, each the size of the plan's call number. Always read exact numbers from the "Voice limits by ScalePods plan" article. When a limit is hit the thing it counts stops (calls pause campaigns, leads are refused, callers hear "can't take your call") and the user presses "See plans and upgrade", which opens the plans in a window on the same page. Never say a limit is bypassable or promise a limit the article doesn't show.
Google Sheet (every plan): one sheet per campaign. Ready-made sheet has an example row (never imported), a "How to use" tab, phone repair for =919… values, "Add leads from the sheet" imports automatically, "Delete sheet" and deleting the campaign move a ready-made sheet to the Drive trash (30 days); own connected sheets are never deleted. Sheet creation errors about Google permission are a server setting on ScalePods' side: offer a support ticket.
Knowledge base (Agent studio → agent → "Prompt & knowledge"): website crawl, FAQs, document upload (PDF/TXT/MD/CSV) and pasted text, saved per agent. At Deploy, FAQs, pasted text, documents and website text (up to about 24,000 characters, FAQs first) are written into the live prompt; anything beyond that is found during the call with the search_knowledge_base tool. Change the knowledge base, then press Deploy again. At least one ready source is required. "Ask AI to write or update the prompt" reads the agent basics, current prompt, variables, tools and every knowledge source. Direction: outbound uses the system prompt; inbound and "both" have a separate inbound script that asks the caller for name, number, e-mail and details; "both" creates two assistants in Vapi (campaigns use the outbound one, the number answers with the inbound one).
Variables: {{name}} placeholders in the first message / system prompt / voicemail. The text is a template and is never rewritten; each call fills the blanks with that lead's values (agent_name and business_name come from the agent). Adding an own variable (e.g. {{city}}) adds that column to the campaign's leads template; download the template again after adding one. Empty cells leave the blank empty. Leads already uploaded keep their old details (re-upload does not overwrite them). Edits save instantly but the live Vapi agent only changes after pressing Deploy again.

Common problems and fixes:
- Campaign is live but no calls: check calling days/hours and timezone in the campaign schedule (calls only go out inside them), the campaign has leads and is not paused, the agent is deployed and has a phone number, Vapi has credits, Twilio is upgraded (trial accounts only call verified numbers). On Vapi setups every account runs 4 calls at the same time (more lines can be bought from Vapi); on Dialnexa the plan sets the number (4, 10, 25, 50). The next call starts when one ends. On Dialnexa also check the wallet balance: campaigns pause when it is low.
- Phone numbers: leads need + and the country code (e.g. +919876543210). Excel turns long numbers into 9.19373E+11 and loses digits — download the Excel template from the campaign (phone column is text) or format the column as Text. "Country for numbers without +" adds the code when missing.
- UK / EU / many countries need an address and a regulatory bundle before Twilio sells a number. In Phone numbers → Buy, numbers that need it show "address required"; the "Compliance" wizard collects business details, address and documents and submits the bundle to Twilio (approval usually 1–3 business days), then the number can be bought with it.
- Call analysis: presets (B2B sales, Real estate, Recruiting, Collections, Appointments, Feedback, Insurance, Loans, Admissions, Healthcare, Home services, Automotive, Order confirmation, Inbound reception) or "Build your own" in the agent's Call analysis step. Every preset handles voicemail, AI call screeners, gatekeepers, no answer, wrong numbers and do-not-call. E-mail alerts: same step, add addresses and pick which stages trigger an e-mail.
- A real conversation longer than ~18 s marks the lead as "contacted" and it is never called again. Voicemail, gatekeepers and AI call screeners don't count as picked up (chosen per agent in Call analysis → "Calls that don't count as picked up"); those leads stay in the queue. Never use the internal term "call_reply_track" with users; say "contacted" or "real conversation".
- Vapi billing errors on calls → add credits/card in Vapi and turn on auto-recharge. On Dialnexa the same error means the wallet is low: add balance in Dialnexa.
- Voices (Vapi): only voices with a preview are listed; some providers (MiniMax, Hume, Inworld) need that provider's key in Vapi → Integrations.`;

export const voicePlugin: AgentDomainPlugin = {
  id: 'voice',
  label: 'Voice calling',
  enabled: true,
  systemGuidance: GUIDANCE,
  kbCategories: ['voice_agents'],
  routes: [
    { route: '/dashboard/voice', label: 'Voice overview', description: 'Live calls and today\'s numbers' },
    { route: '/dashboard/voice/setup', label: 'Agent studio', description: 'Vapi, Twilio, Maqsam or Dialnexa setup, phone numbers, AI key, agents and templates' },
    { route: '/dashboard/voice/campaigns', label: 'Voice campaigns', description: 'Create, upload leads, schedule, launch, pause' },
    { route: '/dashboard/voice/logs', label: 'Call logs', description: 'Recordings, transcripts, AI notes and automation runs' },
    { route: '/dashboard/voice/analytics', label: 'Voice analytics', description: 'Outcomes, answer rate, best hours, and what calls cost' },
  ],
  tools: [
    {
      name: 'get_voice_setup_status',
      description:
        'Live voice setup state of this workspace: which calling setup it uses (stack), Vapi / Twilio / Maqsam / Dialnexa / AI key connections, phone numbers, agents, campaigns and recent billing errors.',
      parameters: { type: 'object', properties: {} },
      tier: 'free',
      creditWeight: 0,
      stepLabelStart: 'Checking your voice setup...',
      stepLabelDone: 'Checked your voice setup',
      async execute(_args, ctx) {
        return { ok: true, data: await getSetupStatus(ctx.workspaceId) };
      },
    },
    {
      name: 'get_voice_costs',
      description:
        "What this workspace's calls really cost in USD over the last N days: total, per call, per minute, split into Vapi, Twilio and AI analysis, and per agent. For a Dialnexa workspace it also has the rupee wallet and spend, for Maqsam the estimated phone-line cost.",
      parameters: { type: 'object', properties: { days: { type: 'integer', description: 'How many days back (default 30, max 365)' } } },
      tier: 'free',
      creditWeight: 0,
      stepLabelStart: 'Adding up your call costs...',
      stepLabelDone: 'Added up your call costs',
      async execute(args, ctx) {
        const days = Math.min(365, Math.max(1, Number(args.days) || 30));
        const c = await voiceCosts(ctx.workspaceId, { from: new Date(Date.now() - days * 86_400_000).toISOString(), to: null });
        return { ok: true, data: { days, totals: c.totals, agents: c.agents.slice(0, 10), stack: c.stack, twilio: c.twilio, dialnexa: c.dialnexa, maqsamEstimate: c.maqsam, aiCostPartlyEstimated: c.aiEstimated, seeMore: '/dashboard/voice/analytics' } };
      },
    },
    {
      name: 'create_support_ticket',
      description:
        'Open a support ticket for the ScalePods developer team (they are e-mailed and reply inside the app). Only after the user agrees or asks for human help.',
      parameters: {
        type: 'object',
        properties: {
          subject: { type: 'string', description: 'Short title' },
          message: { type: 'string', description: 'What the user tried, what happened, what they expected, any error text' },
          category: { type: 'string', enum: [...CATEGORIES] },
          priority: { type: 'string', enum: ['low', 'normal', 'high', 'urgent'] },
        },
        required: ['subject', 'message', 'category', 'priority'],
      },
      tier: 'free',
      creditWeight: 0,
      stepLabelStart: 'Opening a support ticket...',
      stepLabelDone: 'Opened a support ticket',
      async execute(args, ctx) {
        const user = await auth.getUser(ctx.userId).catch(() => null);
        const t = await createTicket(
          { workspaceId: ctx.workspaceId, userId: ctx.userId, email: String(user?.email || '') },
          { subject: String(args.subject || ''), message: String(args.message || ''), category: String(args.category || 'other'), priority: String(args.priority || 'normal'), source: 'chat' },
        );
        return { ok: true, data: { ticket_number: t.number, emailed: t.emailed, replies_at: '/dashboard/support' } };
      },
    },
  ],
};

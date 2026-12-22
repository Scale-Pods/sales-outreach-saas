/**
 * Voice calling knowledge for ScalePods AI and the Help Center.
 *
 * App steps and limits come from this repository (voice panel, plan-limits.ts, the setup guide); Vapi and
 * Twilio basics are summarised from docs.vapi.ai and twilio.com/docs (checked December 2026). Each entry is
 * also seeded into `public.help_articles` (scripts/seed-help-articles.ts), where a published row with the
 * same slug replaces this one, so wording can be edited in Supabase without a deploy.
 */
import type { HelpKbArticle } from '@/lib/ai/kb/articles';
import { PLANS, inr, type PlanId } from '@/lib/saas/plans';

/** Prices come from the one price list, so test prices (₹1/2/3) show here too. */
const priceCell = (id: PlanId) => {
  const p = PLANS.find((x) => x.id === id)!;
  return p.yearlyMonthly === p.monthly ? inr(p.monthly) : `${inr(p.monthly)} (${inr(p.yearlyMonthly)} billed yearly)`;
};

const SETUP = '/dashboard/voice/setup';
const CAMPAIGNS = '/dashboard/voice/campaigns';
const LOGS = '/dashboard/voice/logs';

const voice = (slug: string, title: string, summary: string, app_route: string, tags: string, content_md: string): HelpKbArticle => ({
  slug: `voice-${slug}`,
  title,
  category: 'voice_agents',
  summary,
  app_route,
  tags: tags.split(',').map((t) => t.trim()),
  is_published: true,
  content_md,
});

export const VOICE_HELP_ARTICLES: HelpKbArticle[] = [
  voice('how-it-works', 'How AI voice calling works (Vapi, Twilio and ScalePods)', 'What each service does, what you pay for, and the order of setup, in plain words.', '/dashboard/voice',
    'what is, overview, beginner, vapi, twilio, how it works, start, getting started, voice agent',
    `An **AI voice agent** is a phone assistant: it listens, thinks and speaks on a real call.

**The three parts**
- **Vapi** runs the conversation: speech-to-text (hears), an AI model (thinks), text-to-speech (speaks).
- **Twilio** is the phone company: it gives you the phone number and carries the call.
- **ScalePods** is where you build the agent, upload leads, schedule calls and read results.

**Who you pay:** Vapi and Twilio bill *you* directly for minutes and numbers. Your ScalePods plan limits how much you can use ScalePods. Your own AI key (Anthropic or OpenAI) pays for analysing calls.

**Order of setup:** Vapi account and card → connect Vapi key → Twilio account → connect Twilio → upgrade Twilio → get a number → connect AI key → build and deploy an agent → create a campaign → upload leads → launch.

More: https://docs.vapi.ai/quickstart/introduction`),

  voice('setup-checklist', 'Complete voice setup, step by step', 'Every step from a new account to the first campaign call.', SETUP,
    'setup, guide, steps, first time, onboarding, checklist, start, configure, connect',
    `1. Create a **Vapi** account, add a card and turn on auto-reload.
2. In **Agent studio → Setup**, paste your Vapi **private** key.
3. Create a **Twilio** account.
4. Paste the Twilio **Account SID** and **Auth Token**.
5. **Upgrade** Twilio (add a card). Trial accounts only call verified numbers.
6. Get a phone number (buy one, or import one you already own in Twilio).
7. Connect your AI key (Anthropic recommended, or OpenAI) for call analysis.
8. Pick a template.
9. Edit it, press **Deploy to Vapi**, test with **Call me**.
10. **Voice → Campaigns**: create a campaign (agent, number, days, hours).
11. Choose how to add leads: an **Excel file** (Option A) or a **Google Sheet** (Option B). Both are on every plan.
12. Option A: **Download template**, fill one lead per row (phone with + and country code), drop the file on the upload box and check the column matching.
13. Option B: in the **Google Sheet** card press **Create my Google Sheet**, open it, replace the grey example row with your leads, then press **Add leads from the sheet**.
14. Press **Launch**.
15. Watch the live cards and open a lead to see its calls. With a Google Sheet, every call's result is written back to the lead's row.
16. Read **Call logs**.

The on-screen setup guide walks through the same steps.`),

  voice('vapi-account', 'Create a Vapi account, add a card and turn on auto-reload', 'Vapi needs credits to place calls; with a zero balance calls stop.', SETUP,
    'vapi, account, sign up, billing, card, credits, auto reload, recharge, balance, payment',
    `1. Sign up at https://dashboard.vapi.ai (use your company name for the organization).
2. Open **Billing** and add a card under payment methods.
3. **Buy credits**. Per-minute hosting plus model, voice, transcriber and telephony costs come out of this balance.
4. Turn on **Auto-reload**, for example: below $5, recharge $10.

If the balance reaches $0 and auto-reload is off, Vapi freezes the subscription and no new calls start. ScalePods cannot read your Vapi billing, so you confirm these two steps yourself in the setup guide. The Vapi Billing page needs an **Admin** role.

More: https://docs.vapi.ai/billing/manage-billing-and-credits`),

  voice('vapi-key', 'Find and connect your Vapi private API key', 'Which key to paste, where to find it, and what to do if it is rejected.', SETUP,
    'vapi, api key, private key, public key, connect, invalid key, unauthorized, credentials',
    `1. In the Vapi dashboard open **Organization settings → API Keys**.
2. Copy the **Private** key (not the Public one).
3. In ScalePods open **Agent studio → Setup**, card "Connect your Vapi private API key", paste and save.

**If it is rejected:** check you copied the private key with no spaces, and that it belongs to the organization that has your card and credits. Never send the key in chat, e-mail or a support ticket.`),

  voice('twilio-account', 'Create, connect and upgrade your Twilio account', 'Account SID, Auth Token, trial limits and upgrading.', SETUP,
    'twilio, account sid, auth token, trial, upgrade, verified number, not verified, unverified, authentication failed, 20003, connect, credentials invalid, geo permissions, suspended, auth token, account sid, upgrade twilio',
    `1. Sign up at https://www.twilio.com/try-twilio and verify your e-mail and phone.
2. On the Twilio Console home page copy the **Account SID** (starts with AC) and **Auth Token**.
3. Paste both in ScalePods **Agent studio → Setup**.
4. **Upgrade** the account in Twilio Billing and add a card. Turning on auto-recharge there is recommended.

**Trial limits:** a trial lasts 30 days, can only call **verified** numbers (up to 5), is limited to your sign-up country and has a limited number of free call minutes. Upgrade before real campaigns.

**"Authentication failed" (error 20003):** the SID and token don't match, or the token was rotated. Copy both again.

More: https://www.twilio.com/docs/usage/trials`),

  voice('phone-numbers', 'Get, import, assign and release phone numbers', 'Buy a number, use one you already have, attach it to an agent, or give it back.', SETUP,
    'phone number, buy a twilio number, buy number, twilio number, import, caller id, release, delete number, rent, assign, inbound, plivo, sip, exotel, needs address, address required, not showing in vapi, number missing',
    `Open **Agent studio → Phone numbers**.

- **Buy:** choose a country and number. It is bought on your Twilio account and added to Vapi automatically. Numbers that need documents show "address required".
- **Already own a Twilio number:** import it; it appears once Twilio is connected.
- **Other carriers** (Plivo, Exotel, your own PBX): set them up with Vapi's SIP trunk.
- **Assign:** pick the number in the agent's **Phone number** step, then Deploy. That agent calls from it and answers it. A number attached elsewhere moves when you deploy.
- **Release:** gives the number back to Twilio and removes it from Vapi. Monthly rental stops, charges already made are not refunded, and you may not get the same number back.

There is no plan limit on phone numbers; each campaign calls from one number.`),

  voice('regulatory', 'UK, EU, Australia, India and other countries that need documents', 'Regulatory bundles: what Twilio asks for and how long it takes.', SETUP,
    'regulatory, compliance, bundle, documents, address, kyc, rejected, approval, uk, europe, australia, address required',
    `Phone numbers are a national resource, so many countries require proof of who is using them.

1. In **Phone numbers → Buy**, a number marked "address required" opens the **Compliance** wizard.
2. Choose registered company or individual, then enter the business details and address.
3. Upload the documents it asks for.
4. Submit. The bundle is created on your Twilio account and reviewed by Twilio, usually in **1–3 business days**.
5. Once approved, buy the number with it.

If items are wrong the bundle is saved as a draft: fix them and submit again. You can also ask the ScalePods team to get the number for you (open a support ticket).

More: https://www.twilio.com/docs/phone-numbers/regulatory/getting-started`),

  voice('create-agent', 'Create an AI voice agent: the seven steps', 'Basics, voice, prompt and knowledge, behaviour, number, analysis, deploy.', SETUP,
    'create agent, ai agent, build, wizard, assistant, new agent, inbound, outbound, templates, deploy, edit, import agent',
    `Open **Agent studio → Agents**, or start from **Templates** (lead qualification, appointment setter, inbound receptionist, customer support, real estate, Hindi/Hinglish sales, payment reminder, feedback survey).

1. **Basics:** agent name, business name, direction (outbound, inbound or both), goal in your own words, first message.
2. **Voice:** pick a voice and listen to the preview.
3. **Prompt & knowledge:** write the instructions yourself, follow the step-by-step guide to build them from scratch, or use "Ask AI"; add at least one knowledge source.
4. **Behaviour & tools:** model, interruption, silence timeout, end-call phrases, call transfer.
5. **Phone number:** the number it calls from and answers.
6. **Call analysis:** how each call is judged.
7. **Deploy & test:** **Deploy to Vapi**, then **Call me**.

Everything is saved as you go. After any change press **Update in Vapi** / Deploy again, otherwise live calls use the old version. "Both" creates two assistants: one for outbound, one for incoming.`),

  voice('prompt', 'Write a good prompt and first message', 'How to instruct the agent so it sounds natural and does not invent things.', SETUP,
    'prompt, system prompt, instructions, script, first message, greeting, too long, robotic, hallucinate, makes things up, ask ai, improve',
    `The prompt is read on **every turn**, and every extra word adds delay. Keep it clear and short.

Use these sections:
1. **Who you are** (name, company, role).
2. **Goal** of the call and what counts as success.
3. **Style:** one or two sentences per turn, one question at a time, plain spoken language.
4. **Flow:** greet → check it is a good time → 2–4 questions → next step.
5. **Objections:** what to say to "not interested", "send details", "call later", "are you a robot?".
6. **Limits:** never invent prices or promises; if unsure, offer a callback.

**First message:** short, say who is calling and why, then ask. Example: "Hi {{first_name}}, this is {{agent_name}} from {{business_name}}. Is this a good time for a quick question?"

"Ask AI to write or update the prompt" drafts it from your basics, variables and knowledge (every plan has a monthly allowance). Test with real calls and change one thing at a time.

More: https://docs.vapi.ai/prompting-guide`),

  voice('variables', 'Use variables like {{first_name}} to personalise calls', 'Placeholders are filled from each lead row in your campaign sheet.', SETUP,
    'variables, placeholders, personalise, first_name, city, custom field, blank, column, merge, curly braces, double braces, placeholder',
    `Write {{name}} style placeholders in the first message, prompt or voicemail message. Your text stays a template; each call fills the blanks with that lead's values. {{agent_name}} and {{business_name}} come from the agent.

- A new variable (for example {{city}}) adds a column to the campaign's leads template: **download the template again**.
- An empty cell is left out of the sentence.
- Leads already uploaded keep their old values; re-uploading does not overwrite them.
- Inbound calls don't know the caller, so only {{agent_name}} and {{business_name}} work there.`),

  voice('knowledge-base', 'Teach the agent your business (knowledge base)', 'Website, FAQs, documents and text the agent can use during calls.', SETUP,
    'knowledge base, kb, faq, website crawl, pdf, upload document, wrong answer, does not know, training, information',
    `In **Agent studio → your agent → Prompt & knowledge** add:
- your **website** (crawled),
- **FAQs** (question and answer),
- **documents** (PDF, TXT, MD, CSV),
- **pasted text**.

At Deploy, up to about 24,000 characters (FAQs first) are written into the live prompt; anything beyond that is looked up during the call. **Deploy again after every change.** At least one ready source is required.

**Test it box:** below your sources, type a question a caller might ask and press Test. You see the best matching pieces of your content with the matching words highlighted, and the words that were searched. Common wordings are understood ("who are your clients?" also finds customers, brands and case studies). If it says nothing answers the question, add that answer as an FAQ or a document, then test again.

If the agent answers wrongly, add an FAQ with the exact question and answer. Each plan allows a number of sources of each type: Free 1 website, 1 FAQ, 1 document and 1 pasted text; Basic 3 of each; Growth 10 of each; Enterprise unlimited.`),

  voice('voices-languages', 'Choose a voice and language', 'Voice providers, previews, Hindi and other languages, sounding natural.', SETUP,
    'voice, language, hindi, hinglish, accent, elevenlabs, deepgram, cartesia, azure, preview, sounds robotic, male, female, change voice, change the voice, agent voice, pick a voice, choose a voice, choose voice',
    `In the **Voice** step start with the recommended voices, or browse the Vapi library by provider. Press play to hear a sample, then judge with a real test call.

- Vapi, ElevenLabs, Deepgram, OpenAI, Cartesia and Azure voices run on your Vapi credits.
- Hume, MiniMax, Inworld and some others may need that provider's key in Vapi → Integrations.
- For Hindi or mixed Hindi-English, start from the Hindi/Hinglish template and write the first message the way people actually speak.

For ElevenLabs, lower stability sounds more expressive, higher more consistent.`),

  voice('behaviour', 'Behaviour settings: interruptions, silence, ending and transferring calls', 'How the agent handles pauses, being talked over, hang-ups and handover to a person.', SETUP,
    'interrupt, talks over, silence, timeout, end call, hang up, transfer, human, background sound, temperature, model, latency, slow, delay',
    `In **Behaviour & tools**:
- **Interruption:** higher means the agent stops sooner when the caller speaks. Lower it if background noise keeps cutting it off.
- **Silence timeout:** ends the call when nobody speaks for that long.
- **Ring timeout:** how long it rings before "no answer".
- **End-call phrases:** the call ends when the agent says one.
- **Transfer:** sends the caller to a person's number (Basic plan and above).
- **Model and creativity:** lower creativity is more consistent.

**Slow or long pauses:** shorten the prompt, pick a faster model, and test again.

All of these settings are on every plan except **Transfer**, which needs Basic or higher. On the Free plan the switch stays off and shows an upgrade note; if a Free workspace had it on, it is switched off when the agent is deployed.`),

  voice('test-call', 'Test your agent before calling real leads', 'Place a test call to your own phone and check the result.', SETUP,
    'test call, call me, trial, verify, listen, check, sample, before launch, call me, call me button, how many test calls, test calls limit, sounds right, check the agent',
    `1. Press **Deploy to Vapi**.
2. In **Deploy & test**, enter your number with + and country code and press **Call me**. It behaves exactly like a campaign call.
3. Then check the recording, transcript and analysis in **Call logs**.

Try interrupting, asking a price, saying "not interested" and staying silent. On a Twilio trial your number must be verified first. The Free plan includes 10 test calls; paid plans are unlimited.`),

  voice('call-analysis', 'Call analysis, lead stages and hot-lead alerts', 'How calls are judged, how to choose stages, and how to get e-mail alerts.', SETUP,
    'analysis, sentiment, lead status, stage, preset, hot lead, interested lead, notify me, notification, alert, email alert, google sheet, positive, note, ai key, picked up, not count as picked up, analysis not running',
    `After every call AI reads the transcript and gives a **sentiment**, a **lead stage** and a **short note**, using your own Anthropic or OpenAI key.

- In the **Call analysis** step pick a preset for your business (B2B sales, real estate, recruiting, collections, appointments, insurance, loans, admissions, healthcare and more) or "Build your own". Every preset handles voicemail, AI screeners, gatekeepers, no answer, wrong numbers and do-not-call.
- **E-mail alerts:** add addresses and choose the stages that send one.
- **Google Sheet:** results can be written into a sheet after each call (see "Google Sheet sync for leads and call results").

Your own stages and e-mail alerts are on every plan; "Ask AI" to set the analysis up needs Basic or higher. Change settings, then Deploy again.`),

  voice('ai-key', 'Connect your Anthropic or OpenAI key for call analysis', 'Where to get the key and what analysis costs.', SETUP,
    'ai key, anthropic, openai, claude, gpt, api key, analysis not working, billing, cost',
    `- **Anthropic:** console.anthropic.com → Settings → API keys (add billing under Plans & Billing).
- **OpenAI:** platform.openai.com → API keys.

Paste it in "Connect your AI key" on Agent studio; it is tested before saving. Only answered calls are analysed and each costs a small fraction of a dollar, less on smaller models. If analysis stops, check that the key is valid and the provider account has credit.`),

  voice('campaigns', 'Create, schedule, launch, pause and delete a campaign', 'Calling days, hours, time zone, number of attempts and controls.', CAMPAIGNS,
    'campaign, launch, pause, resume, delete, schedule, timezone, calling hours, days, retries, attempts, follow up',
    `1. **Voice → Campaigns → New campaign:** name, deployed agent, phone number.
2. **Schedule:** time zone, calling hours, preferred days, and for each attempt how many days after the lead is added and at what time. A call falling on another day moves to the next preferred day.
3. **Download template**, fill it, upload it.
4. **Launch.** Calls start within a minute inside calling hours.

- **Pause** stops new calls; **Resume** continues.
- Schedule changes re-plan only calls not made yet.
- Once a lead has a real conversation, their remaining attempts are cancelled in every campaign.

**Editing the call schedule:** each attempt has "days after the previous attempt" and a time. The schedule always stays in order (call 1, then 2, then 3) and the last call must fall inside your plan's follow-up window, so a gap you pick is shortened automatically when it would go past the window. When you reach your plan's calls-per-lead, the add button shows **Limit reached**; press it to see what each plan allows and upgrade.

**When the plan runs out:** if all your calls for the period are used, running campaigns are paused automatically and a note appears in Automation runs. They can be resumed after the monthly reset or an upgrade. Leads beyond your plan's lead allowance are not added and the upload says how many you have room for.

How many campaigns run, how many calls you can make and how long the follow-up sequence can be depend on your plan: Free 3 calls per lead over 7 days, Basic 6 over 14 days, Growth 12 over 30 days, Enterprise 30 over 60 days.`),

  voice('leads-upload', 'Prepare and upload your leads', 'The template, phone number format, Excel and Google Sheets problems.', CAMPAIGNS,
    'leads, upload, csv, excel, template, column mapping, invalid number, e.164, 9.19e+11, google sheets, import, duplicate, country code',
    `1. Use the campaign's **Download template**; it matches your agent's variables.
2. One lead per row.
3. Phone numbers need **+ and the country code**, no spaces: +919876543210, +14155550123.
4. Upload, then check the column matching.

- Excel showing 9.19E+11 has lost digits: use the template, where the phone column is text.
- Google Sheets: **File → Download → Excel (.xlsx)**.
- Numbers without + can get a country code from "Country for numbers without +".
- Re-uploading does not overwrite existing leads.

**Using Google Sheets instead:** open the campaign and use the **Google Sheet** card to create a ready-made sheet (or connect your own), then press **Add leads from the sheet** in the leads step. Up to 2,000 rows are imported at a time. Details: "Google Sheet sync for leads and call results".`),

  voice('google-sheet', 'Google Sheet sync for leads and call results', 'Create a ready-made sheet or connect your own, import leads and get every call written back.', CAMPAIGNS,
    'google sheet, sheets, spreadsheet, sync, write back, results, sentiment column, notes, duration, import from sheet, template sheet, share, editor, confirmation code, service account, crm',
    `Each campaign can be linked to **one Google Sheet**. Leads come in from it, and after every analysed call the result is written back to the lead's row. It is on every plan.

**Option 1: ready-made sheet (easiest)**
1. Open the campaign and find the **Google Sheet** card.
2. Enter your Google e-mail and press **Create my Google Sheet**. ScalePods makes a sheet with the right columns (Phone, First name, Last name, Email, Company, Job title and your agent's variables) and shares it with that e-mail as an editor. You can create up to 5 a day per workspace.
3. The first row under the headings is a grey **example row** (+14155550123, "Delete this row"). Replace it with your first lead, or delete it. It is never imported as a lead. A second tab, **How to use**, explains the columns.
4. Add your leads. Type phone numbers with + and the country code. If Sheets shows =919876543210 or drops the +, ScalePods repairs it on import (11 to 15 digits).
5. Press **Add leads from the sheet** in the campaign. The leads are matched to your agent's columns automatically and added in one go (up to 2,000 rows each time), then the page scrolls to the leads so you can see them. Press it again whenever you add more rows; leads already added are skipped.

**Option 2: your own sheet**
1. Share your sheet as **Editor** with the ScalePods service e-mail shown in the card.
2. ScalePods writes a confirmation code in a tab called "ScalePods connection". Type that code back in the card to prove the sheet is yours. Only then is it connected.
3. Choose the tab and the phone column.

**Result columns:** pick which results to write and the column for each: status, sentiment, notes, next action, interest, outcome, duration, call time, call number, appointment and recording link. Missing columns are added to the sheet for you. Press **Update sheet with past calls** to fill in calls made earlier.

- Leads are matched by phone number, so +91 98765 43210 and +919876543210 are the same lead. The latest call for a number wins.
- Writing to the sheet never delays or stops calls. If it fails, the card shows the reason and the next call tries again. A very busy account can see writes arrive a little late because Google limits how fast a sheet can be written.
- Don't rename or delete the phone column. Keep the sheet shared with the ScalePods e-mail.
- **Disconnect** removes the link only; your sheet and its data stay yours.
- **Delete sheet** (ready-made sheets only) moves the sheet to the Google Drive trash, where it stays for 30 days, and unlinks it. Your own connected sheets are never deleted by ScalePods.
- **Deleting a campaign** also moves its ready-made sheet to the trash. A sheet you connected yourself is left alone.
- If creating a sheet fails with a Google permission message, that is a server setting on ScalePods' side (the sheet storage is not set up), not something wrong in your account. Open a support ticket.
- The setup guide has steps for the whole sheet flow (create, fill, import, results).`),

  voice('contacted-rules', 'Why a lead was or was not called again', 'What counts as a real conversation, voicemail, screeners and do-not-call.', CAMPAIGNS,
    'contacted, not called again, voicemail, gatekeeper, screener, retry, stop, do not call, dnd, answered',
    `- A real conversation longer than about 18 seconds marks the lead **contacted**; they are not called again.
- **Voicemail, gatekeepers and AI call screeners** don't count as picked up (configurable in Call analysis → "Calls that don't count as picked up"), so the lead stays in the queue.
- No answer keeps the lead in the queue until attempts run out.
- A **do-not-call** request stops further calls.`),

  voice('not-calling', 'My campaign is live but no calls are going out', 'Checklist for calls that never start.', CAMPAIGNS,
    'not calling, no calls, stuck, queued, not working, not starting, campaign live, troubleshoot, nothing dialled, not dialling, why no calls, calls not going',
    `Check in this order:
1. Is it inside the campaign's **calling days and hours** in its **time zone**?
2. Is the campaign launched (not paused), with leads that are not already contacted or out of attempts?
3. Is the agent **deployed**, with a phone number?
4. Does Vapi have **credits** and a working card?
5. Is Twilio **upgraded**? Trial accounts only call verified numbers.
6. Is the destination country allowed in Twilio **Geo permissions**?
7. Have you used up your plan's calls for the period? (There is no daily limit.) If so the campaign was paused automatically; see "I hit a plan limit". Also check each lead has not reached your plan's calls per lead.
8. Are all call lines busy? The next call starts when one ends.

**Agent studio** and **Call logs → Automation runs** show errors. If everything looks right, open a support ticket.`),

  voice('call-errors', 'Call failed: what the Vapi and Twilio errors mean', 'Common ended reasons and error codes with their fixes.', LOGS,
    'error, failed, ended reason, endedReason, 21219, 21215, 21210, 21211, 13224, insufficient credits, frozen, silent, dropped, busy, did not answer',
    `**Never started**
- \`error-subscription-insufficient-credits\`: add Vapi credits, turn on auto-reload.
- \`error-subscription-frozen\`: payment failed; update the card in Vapi.
- \`error-subscription-concurrency-limit-reached\`: all lines busy; wait or buy more.
- "must be a valid phone number in the E.164 format": add + and country code.

**Twilio codes**
- **21219:** trial account calling an unverified number. Verify it or upgrade.
- **21215:** country blocked. Enable it in Twilio Voice → Settings → Geo permissions.
- **21210:** the "from" number is not yours or not verified.
- **21211 / 13224:** the number dialled is invalid.

**After ringing**
- \`customer-did-not-answer\`, \`customer-busy\`: normal.
- \`silence-timed-out\`, \`exceeded-max-duration\`: adjust timeouts.
- Errors containing \`llm-failed\`, \`voice-failed\` or \`transcriber-failed\`: that provider or its key or credit has a problem.

More: https://docs.vapi.ai/calls/call-ended-reason and https://www.twilio.com/docs/api/errors`),

  voice('call-quality', 'Spam labels, voicemail and answer rates', 'Why people do not pick up and how to improve it.', CAMPAIGNS,
    'spam, scam likely, not picking up, answer rate, voicemail detection, voicemail message, best time, compliance, consent',
    `- Use a **local number** for the country you call.
- Call at sensible local hours; **Voice analytics** shows your best hours.
- Keep volume per number moderate; very high volume can get a number labelled as spam.
- Say who is calling and why in the first sentence.
- With answering-machine detection on, the agent leaves your voicemail message or hangs up instead of talking to the machine.
- Only call people you are allowed to call, and honour do-not-call requests. Rules differ by country, so check yours.`),

  voice('call-lines', 'How many calls run at once (concurrency and buying more lines)', 'Call lines, plan limits and buying extra lines in Vapi.', CAMPAIGNS,
    'concurrency, call lines, balance low, campaigns paused, wallet low, campaign paused dialnexa, dialnexa lines, dialnexa concurrency, simultaneous, parallel, at once, speed, more calls, reserved concurrency, buy lines, one at a time, one by one, concurrency limit, calls going one at a time',
    `One **line** is one call at a time, shared by all campaigns and incoming calls. Every account has **4 lines**, on every ScalePods plan.

**To buy more:**
1. Open **Voice → Campaigns → Calling settings → Get more call lines**.
2. Choose how many calls you want at the same time.
3. Press **Open Vapi billing**, then in Vapi: **Billing & Payment → Packages → Add-ons → Concurrent call lines**. An extra line is about $10 a month (Vapi's Core package, $29 a month, includes 10). Vapi shows the exact charge before you pay.
4. Come back, tick "My Vapi account has these lines" and press **Use N lines**. The number is saved and shown in Calling settings.

ScalePods cannot buy lines for you (Vapi has no way to do that from outside). It checks Vapi's real limit on the next calls and lowers the setting if the lines are not there. You can lower the number at any time.

The same window shows what Twilio is doing right now (calls in progress, ringing, queued). Twilio starts about 1 new call per second by default, and up to 5 with an approved Business Profile.

**On the Dialnexa setup there is nothing to buy.** Dialnexa does not sell call lines, so ScalePods sets the ceiling by your plan: **Free 4, Basic 10, Growth 25, Enterprise 50** calls at once. In **Get more call lines** choose any number up to your plan's ceiling; there is no confirmation step. Start low and raise it while you watch your Dialnexa balance, because every call is paid from your wallet.

Two safety nets protect you on Dialnexa. If Dialnexa turns calls away for being too many at once, ScalePods **halves the number** (never below 1) and tells you in the activity log; raise it again when you are ready. If your **Dialnexa balance falls under about ₹50**, or Dialnexa says the balance is too low, your **campaigns pause** (the lead's call is kept, not marked failed) until you add balance in Dialnexa and resume them.

More: https://docs.vapi.ai/billing/purchase-call-concurrency`),

  voice('inbound', 'Incoming calls: a second agent with its own hours', 'One campaign, one number, an outbound agent and an optional incoming agent that answers 24 hours or at set hours.', CAMPAIGNS,
    'inbound, incoming call, callback, receptionist, 24x7, business hours, office hours, closed, answer calls, two agents, attach agent',
    `Each campaign has **one phone number**, **one outbound agent** that calls your leads, and optionally **one incoming agent** that answers when someone calls the number.

1. In **Agent studio**, create the incoming agent with direction **Inbound** (or **Both**) and deploy it.
2. When creating the campaign, pick it under **Incoming calls agent**. For an existing campaign, open it and use the **Incoming calls** card.
3. Choose **24 hours a day** or **Only during set hours** (days, opening and closing time, timezone, and what is said when closed). A closing time earlier than the opening time runs past midnight.
4. Press **Save incoming calls**.

These hours are separate from the outbound calling schedule, and incoming calls are answered even while the campaign is paused. One number can have an incoming agent in only one campaign.

Incoming calls have their own allowance, the same size as your outgoing calls (Free 100 in total, Basic 1,200 a month, Growth 30,000 a month, Enterprise 150,000 a month). They don't use up your outgoing calls. When it is used up, callers hear a short "we can't take your call right now" message until the next month or an upgrade.

A plan's **voice agents** number is how many different agents you can save. A higher number is better: Free 2, Basic 6, Growth 30, Enterprise unlimited. One agent can be reused in several campaigns.`),

  voice('results', 'Call logs, recordings, transcripts and analytics', 'Where to read what happened on each call.', LOGS,
    'logs, recording, transcript, history, analytics, report, answer rate, outcome, listen, automation runs',
    `- **Call logs:** every campaign and test call, with outcome, sentiment, note, transcript and recording.
- **Campaign page:** live status; open a lead to see each attempt.
- **Voice analytics:** calls placed and connected, outcomes, answer rate, best hours and cost.
- **Automation runs:** what the scheduler and call analysis did, useful when something fails.`),

  voice('costs', 'What calls cost, roughly', 'Vapi minutes, Twilio minutes, number rent and analysis. Estimates, not quotes.', '/dashboard/voice/setup',
    'cost, what do calls cost, vapi twilio cost, price, how much, expensive, per minute, charges, budget, billing, bill high, vapi bill, why expensive, total spent',
    `**Where to see your real spend**
- **Voice → Analytics → What calling cost you:** total, average per call and per minute, split into Vapi, Twilio and AI call analysis, a table per agent and the latest calls one by one. Pick the dates at the top.
- **One agent:** open it in Agent studio and go to the last step. The "Cost of this agent" card shows **Vapi per minute** (measured from your real calls, with the split between speech-to-text, model, voice and platform; before any call it shows Vapi's published range of about $0.08–0.13), **Twilio per minute** with a country dropdown (exact rates once your Twilio account is connected, approximate otherwise) and **per minute together**. It refreshes every 30 seconds. Place a test call to get a real figure.
- You can also ask me "how much did my calls cost this month?".

**What makes up one call**
- **Vapi:** speech-to-text, the AI model that talks, the voice and Vapi's own fee. Taken from what Vapi charged for that call.
- **Twilio:** the phone line, taken from your Twilio account. A new call can take a few minutes to be priced. The number's monthly rent is shown separately.
- **AI call analysis:** your Anthropic or OpenAI key reads the transcript after an answered call. Calls made before cost tracking started are estimated.

**Rough figures before you have calls** (providers bill you directly and prices change)
- Vapi, all-in per connected minute: about $0.08–0.13.
- Twilio per minute: US/Canada about $0.014, UK $0.02, Australia $0.04, India $0.045, UAE $0.12.
- Phone number: about $1.15 a month for a US number.
- Analysis: a fraction of a cent to a few cents per answered call.
So a 2-minute call to India is roughly $0.25–0.40.

The ScalePods plan price is separate and is in rupees. Check https://vapi.ai/pricing and https://www.twilio.com/voice/pricing`),

  voice('plans', 'Voice limits by ScalePods plan', 'Leads, calls, attempts, lines, agents, numbers and features per plan.', '/dashboard/billing',
    'plan, limit, free plan limit, free plan limit for calls, upgrade, free, basic, growth, enterprise, quota, how many, locked, incoming calls allowed, how many agents can I create, agent limit, how many agents, agents allowed, price, upgrade plan, per month',
    `| | Free | Basic | Growth | Enterprise |
|---|---|---|---|---|
| Price per month | ₹0 | ${priceCell('basic')} | ${priceCell('growth')} | ${priceCell('enterprise')} |
| Campaigns | 1 in total | 3 at once | 15 at once | Unlimited |
| Outgoing AI calls | 100 in total | 1,200/month | 30,000/month | 150,000/month |
| Incoming AI calls (counted separately) | 100 in total | 1,200/month | 30,000/month | 150,000/month |
| New leads | 100 in total | 1,200/month | 30,000/month | 150,000/month |
| Test calls | 10 | Unlimited | Unlimited | Unlimited |
| Voice agents | 2 | 6 | 30 | Unlimited |
| Users on your company domain | 3 | 5 | 8 | 10 |
| Ask AI script writing per month | 10 | 30 | 200 | 2,000 |
| Ask AI call analysis setup | No | Yes | Yes | Yes |
| Knowledge sources of EACH type (website, FAQs, document, pasted text) | 1 | 3 | 10 | Unlimited |
| Calls per lead (follow-up sequence) | 3 | 6 | 12 | 30 |
| Follow-up window | 7 days | 14 days | 30 days | 60 days |
| Transfer live calls to a human | No | Yes | Yes | Yes |
| Google Sheet sync | Yes | Yes | Yes | Yes |

**Included on every plan:** all voice templates, building an agent from scratch, model and call settings, your own call analysis stages and e-mail alerts, agent import, Google Sheet sync, and any number of phone numbers (one number per campaign). Transferring a live call to a human is on Basic and above.

**Calls and leads mix:** your plan sets the most calls per lead (Free 3, Basic 6, Growth 12, Enterprise 30) and the follow-up window (7, 14, 30 and 60 days). Within your call allowance, spend calls how you like, for example 20 leads × 5 calls or 50 leads × 2 calls. The campaigns page shows progress bars for how much is left.

**Calls at the same time** are not a plan limit: every account has 4, and more lines are bought from Vapi.

Incoming calls are counted separately from outgoing ones, so a busy phone line cannot use up your outbound allowance.

**Upgrading:** anywhere you see Upgrade, Limit reached or See plans, a window opens on the same page with the plans. Choose monthly or yearly, pay, and you land back on the same screen with the new limits active; nothing you were doing is lost. Cancelling keeps the paid plan until the end of the period you paid for.

**Resets:** Basic, Growth and Enterprise allowances reset on the 1st of each month (calls, leads, Ask AI). The Free plan's 100 calls, 100 leads and 10 test calls do not reset: they are for the life of the account.

The ScalePods price does not include what Vapi, Twilio and your AI provider charge for the calls themselves.`),

  voice('limit-reached', 'I hit a plan limit: what happens and what to do', 'What each limit does when reached (calls, leads, agents, campaigns, knowledge, test calls, Ask AI) and how to continue.', '/dashboard/billing',
    'limit reached, limit, quota, used up, upgrade, blocked, cannot add, cannot upload, paused automatically, plan allows, 402, out of calls, out of leads, free plan ended',
    `Each limit stops only the thing it counts. Everything else keeps working.

- **Calls used up:** no new calls are dialled and running campaigns are paused automatically. Resume them after the monthly reset (paid plans) or after upgrading. Free plan: the 100 calls are for life.
- **Incoming calls used up:** callers hear "we can't take your call right now". Outgoing calls are not affected.
- **Leads used up:** an upload is refused with how many leads you still have room for. Delete nothing: deleting a campaign or leads does not give the allowance back.
- **Calls per lead / follow-up window:** the schedule editor shows **Limit reached** and shortens gaps so the last call fits the window.
- **Campaigns:** Free allows 1 campaign in total (a deleted one still counts). Paid plans limit campaigns running at once: pause one first.
- **Voice agents, knowledge sources, test calls, Ask AI:** adding another is refused with the plan's number. Free test calls are 10 for life.
- **Transfer to a human:** switched on from Basic. On Free it shows an upgrade note.

**To continue:** press the **See plans and upgrade** link in the message, or open **Billing**. The plans open in a window on the same page and the new limits apply right after payment. The Billing page and the campaign page show progress bars for what is used and what is left.

If you believe a limit is wrong (for example you just upgraded and it still says Free), refresh once, then open a support ticket with the workspace name.`),

  voice('security-support', 'Keeping keys safe and getting human help', 'What to share, what never to share, and how to open a ticket.', '/dashboard/support',
    'support, ticket, human, help, contact, security, api key, password, stuck',
    `Paste API keys only into ScalePods' own key fields, never into chat or tickets. If a key was exposed, create a new one in Vapi, Twilio or your AI provider and reconnect.

For help, ask ScalePods AI to open a ticket, or go to **Help & Support**. Include the campaign or agent name, the time of the call and the exact error text.`),

  voice('which-setup', 'Which voice setup you get: Twilio, Maqsam or Dialnexa', 'The questions asked when you first open Voice, and the setup recommended for your country.', '/dashboard/voice',
    'can a us company use dialnexa, us company use dialnexa, use dialnexa in the us, qualifying questions, guide, pdf, guides, is it worth it, profile, recommended, recommendation, choose, pick, us company dialnexa, indian company vapi, setup, country, india, uae, dubai, us, uk, twilio, maqsam, dialnexa, change answers, which provider',
    `The first time you open **Voice** we ask a few questions: company, your name and phone, industry, **the country you will call**, what the calls are for, how many per month, and whether the agent calls out, answers, or both.

| Country you call | **Recommended** setup: AI agent | Phone numbers |
|---|---|---|
| United States, United Kingdom, other countries | Vapi | Twilio |
| UAE, Saudi Arabia, Qatar, Kuwait, Bahrain, Oman (the Gulf / GCC) | Vapi | Maqsam |
| India | Dialnexa | Dialnexa |

**It is a recommendation, not a rule.** After you pick the country, the three setups are shown as cards with the recommended one tagged, and you choose. For example, a US company can pick Dialnexa (Dialnexa sells numbers in other countries too), and an Indian company can pick Vapi + Twilio. Whatever you choose, plans, limits and features are the same.

To change your answers, open **Agent studio** and press **Change answers** next to your setup. If the setup changes, connect the new accounts and **deploy your agents again** before launching campaigns. Mixing providers inside one setup (for example Dialnexa agents on a Twilio number) is not available yet: a setup is the agent and its phone numbers together. See **Who does what in each voice setup** for what you do and what we do in each one.

**Guides to read before you choose (PDF):** Vapi + Twilio at /guides/scalepods-guide-vapi-twilio.pdf, Vapi + Maqsam at /guides/scalepods-guide-maqsam-vapi.pdf, and Dialnexa at /guides/scalepods-guide-dialnexa.pdf. Each one says who the setup is for, how it is set up, who bills what, and when it is or is not worth it. They are also linked from the setup cards, the landing page and the pricing page.`),

  voice('setup-uae-maqsam', 'Gulf (GCC) setup: Vapi with a Maqsam number in the UAE, Saudi Arabia, Qatar, Kuwait, Bahrain or Oman (we arrange the number)', 'How a Gulf number is set up: you send a request with your trade licence details and we connect the Maqsam number to your Vapi account.', SETUP,
    'maqsam, uae, dubai, abu dhabi, sharjah, scheduler, schedule, calling hours, trade licence, kyc, sip, sip trunk, vapi, number, telephony, setup, request, connect',
    `In the Gulf (**UAE, Saudi Arabia, Qatar, Kuwait, Bahrain and Oman**) the phone number comes from **Maqsam**. Maqsam asks for your company's **trade licence in the country you want the number in** (KYC) before it gives out a number, and it has to switch on the line for Vapi. A customer cannot do that alone, so **ScalePods arranges the number for you** and connects it to your Vapi account.

**What you do**
1. Create your **Vapi** account, add credits, and connect your Vapi **private** key in **Agent studio → Setup** (steps 1 and 2).
2. In step 3, **Get my Maqsam number**, fill in the request once: company legal name (as on the licence), trade licence number, who issued it (for example Dubai Economy and Tourism, or the Ministry of Commerce in Saudi Arabia), a contact person and phone, the country (UAE, Saudi Arabia, Qatar, Kuwait, Bahrain or Oman), the city, the number type (landline, mobile, toll-free or any), and whether the agent calls out, answers, or both. Press **Send request to ScalePods**.
3. Reply to our e-mail with a **copy of your trade licence** (a PDF or a photo). Do not paste it into the form or a ticket.
4. Carry on while you wait: connect your AI key, then build and deploy your agent. You do not need the number for that. To hear the agent before the number is ready, open your Vapi dashboard, go to Assistants, pick the agent and press **Talk to assistant**. The phone test call and your campaigns need the number.

**What we do**
1. Get the number from Maqsam and ask them to switch on the line for Vapi.
2. Connect the number to **your own Vapi account** from our developer portal, using the Vapi details you send us by e-mail (never in a ticket). **We never ask for your Vapi password in ScalePods**, and you never type SIP details.
3. The Maqsam card turns green on its own. The number is **attached automatically** to your agents that have no number yet, so you do not have to redo the agent. Then make a phone test call and create your campaign.

You never have to wait for the number to build your agent: the **Phone number** step can be skipped on this setup, and you can test the agent in your browser through the Vapi dashboard (Test the agent in your browser).

**Costs.** Your ScalePods plan covers the platform. Maqsam charges **$50 per month for each number**, asks for a **$300 monthly commitment**, and adds **$0.02 per minute** to connect the number to the voice agent, on top of the per-minute call rate. Vapi is separate and pay as you go. See the article on Maqsam pricing for details. By sending the request you agree to these charges.


**Plans, schedules and features are the same as on the other setups.**

If something changes (a different city, number type, or licence), press **Message us about this request** or open a ticket from **Help & Support**. Never write passwords or API keys in a ticket.`),

  voice('maqsam-pricing', 'Gulf (Maqsam): what it costs, $50 per number, $300 minimum, $0.02 per minute', 'The fixed Maqsam charges (number, minimum commitment, connection fee), how calls are priced, and how Vapi billing differs.', '/dashboard/voice/setup',
    'maqsam, pricing, price, cost, charges, monthly, per month, rollover, lost, wasted, expire, prepaid, $50, 50 dollars, number cost, $300, minimum, minimum commitment, commitment, recharge, carry forward, $0.02, 0.02, connection fee, connect number to agent, uae, vapi, pay as you go, per minute, how much, expensive',
    `On the Gulf (Maqsam) setup, for any of the six countries, you pay three parties. ScalePods only bills your plan.

**Maqsam (the phone line), paid to Maqsam**
| Charge | Amount |
|---|---|
| Each phone number | **$50 per month** |
| Monthly commitment | **$300 per month** |
| Connecting the number to the voice agent | **$0.02 per minute**, added to the call rate. Maqsam keeps it |
| Calls | Per minute by country, from the Maqsam rate table in the guide and under Costs |

- If you ask for several numbers (for example one for each team or kind of lead), each one is $50.
- **Rollover:** if less than $300 is used in a month, the unused money is **lost**. If you load more than $300, the amount **above $300 carries forward** to the next month. Size your usage to the commitment.
- **Vapi is different:** it is pay as you go, so the more calls your agent makes, the more you pay Vapi. Maqsam is one prepaid account with a monthly commitment, regardless of how many calls you make.
- **Moving to your own accounts:** until your own Vapi and Maqsam accounts are set up, calls run through the ScalePods accounts. We move them to your accounts before you add leads, so the usage is billed to you.
- **Running 24x7:** the calling engine has to run all the time, which has a hosting cost. Ask ScalePods for the current amount in a support ticket; it is not part of the Maqsam charges.
- The rate table in ScalePods shows the call rate plus the $0.02, as a total per minute. You can also download the full Maqsam rate list as a PDF from the table.
- Maqsam sets these terms and can change them. Your Maqsam agreement and invoice are the final word.

**Vapi (the AI agent), paid to Vapi.** Vapi is pay as you go: the more calls and minutes your agent makes, the more you pay. It is separate from Maqsam.

**ScalePods plan.** The same as on every setup.

**When this setup is not a good fit.** If you do not want the $300 monthly commitment and $50 per month for each number, the Vapi + Twilio setup may suit you better. Read the guide (PDF) for each setup on the pricing page. Pressing **Send request to ScalePods** means you agree to the Maqsam charges. If you would rather talk it through first, open a support ticket from **Help & Support**.`),

  voice('maqsam-number-request', 'Gulf: what we need for your Maqsam number request', 'The details and documents asked for when you request a number in the UAE, Saudi Arabia, Qatar, Kuwait, Bahrain or Oman, and what happens next.', SETUP,
    'maqsam, gcc, gulf, saudi arabia, ksa, riyadh, jeddah, qatar, doha, kuwait, bahrain, oman, muscat, uae, request, trade licence, licence, license, kyc, documents, number, free zone, dubai economy, contact person',
    `Maqsam verifies your company before it gives out a number. This is what the **Get my Maqsam number** form asks for, and why.

| Field | Why |
|---|---|
| Country for the number | UAE, Saudi Arabia, Qatar, Kuwait, Bahrain or Oman. The licence must be from that country |
| Company legal name | Must match the trade licence |
| Trade licence number | Used for Maqsam's KYC |
| Issued by | The authority or free zone that issued the licence |
| Contact person and phone | Maqsam may need to reach someone at your company |
| City for the number | For example Dubai, Abu Dhabi, Riyadh, Jeddah, Doha, Kuwait City, Manama or Muscat |
| Number type | Landline, mobile, toll-free, or any |
| Calls | Outbound, inbound, or both |

After you send it:
1. We e-mail you for a **copy of the trade licence** (PDF or photo). Check your spam folder too.
2. We get the number from Maqsam. How long this takes depends on Maqsam's checks.
3. We connect it to your Vapi account. The step turns green on its own.

You can keep building your agent while you wait. Your agent can be created and deployed to Vapi, but choosing the number, the test call and campaigns wait for the number.

You can send the request only once. To change something, press **Message us about this request** or open a ticket.`),

  voice('setup-india-dialnexa', 'India setup: Dialnexa for the agent and the number', 'One Dialnexa account runs both the AI agent and the phone line. KYC happens on Dialnexa, the rest is done in ScalePods.', SETUP,
    'dialnexa, set up dialnexa, from scratch, getting started, how to start, steps, india, api key, number, kyc, balance, wallet, setup, connect, inr, rupees, transcript, gst, pan, udyam, documents',
    `Dialnexa does not let other apps create accounts, send KYC documents or add money, so step 1 happens on their site. Everything after it is done in ScalePods, and you can ask for help at every step.

1. Sign up at https://app.dialnexa.com and start **KYC** straight away (usually approved within one business day). Have ready your company's legal name, a registration proof (certificate of incorporation or Udyam) and a tax proof (GST certificate or business PAN), each as a PDF, PNG or JPG up to 5 MB, and accept their terms. Add balance to the wallet. Calls stop at zero balance.
2. In Dialnexa open **Settings → API Keys**, copy the key and paste it in **Agent studio → Setup**.
3. **Check your balance and KYC.** ScalePods reads your wallet and shows the balance (a warning shows when it is empty or under ₹500). Dialnexa does not share KYC status, so press **My KYC is approved** once Dialnexa shows it approved.
4. **Get your phone number.** Search and buy it in ScalePods: choose the country, type (mobile, local or toll-free) and an optional city, then press **Buy**. The number is charged to your Dialnexa wallet. **Shared numbers can only call out**; use your own number if the agent should answer calls.
5. Connect your AI key for call analysis.
6. Build an agent, choose a Dialnexa voice and language, press **Deploy to Dialnexa**, then **Call me**.
7. Create a campaign and launch it.

If buying a number fails, the message says why: KYC not approved yet, balance too low, a monthly spend cap in Dialnexa, or (for Indian numbers) a compliance ID that Dialnexa support has to attach to your account. Fix that in Dialnexa and try again. If Dialnexa's answer is lost, check **Phone Numbers** in Dialnexa before buying again, so you are not charged twice. Until KYC is approved, Dialnexa only lets a number call your own registered phone.

**Schedules, plan limits and features are the same as on the Vapi setups.** Two things work a little differently: outside your incoming-call hours the agent is taken off the number, so no closed message is played; and calls at once follow your plan (4, 10, 25 or 50) instead of lines you buy. Costs are billed in rupees (shown in dollars in reports, at an approximate rate). Transcripts arrive just after each call ends.`),

  voice('setup-who-does-what', 'Who does what in each voice setup', 'A side-by-side of the three setups: what you do, what ScalePods does, and who you pay.', SETUP,
    'twilio, maqsam, dialnexa, vapi, who does what, kyc, documents, number, billing, setup comparison, trade licence, compliance',
    `| | US, UK, other countries | Gulf: UAE, Saudi Arabia, Qatar, Kuwait, Bahrain, Oman | India |
|---|---|---|---|
| AI agent | Vapi | Vapi | Dialnexa |
| Phone numbers | Twilio | Maqsam | Dialnexa |
| Documents for the number | Twilio compliance wizard in ScalePods (some countries) | Trade licence of the Gulf country, sent to us by e-mail | Company documents sent to Dialnexa on their site |
| Who gets the number | You buy or import it in ScalePods | We get it from Maqsam and connect it to your Vapi | You search and buy it in ScalePods once KYC is approved |
| Wallet and billing | Vapi and Twilio, paid by you directly | Vapi and Maqsam, paid separately from your plan | Dialnexa wallet, in rupees |
| Help | Ticket at any step | Ticket at any step | Ticket at any step |

**Your ScalePods plan** covers the platform: campaigns, calls counted against your plan, agents, analysis and logs. It is the same on all three setups.

**Your keys.** ScalePods uses the API keys you connect only to do the setup you ask for (for example creating your agent, or connecting your Maqsam number to your Vapi account). They are stored encrypted. We never ask for your Vapi, Twilio or Dialnexa passwords, and you should never write keys or passwords in a ticket or in chat.`),

  voice('faq-maqsam-dialnexa', 'Questions about the Gulf (Maqsam) and India (Dialnexa) setups', 'Quick answers: licences, KYC, who connects the number, timing, and why a step needs your confirmation.', SETUP,
    'faq, maqsam, dialnexa, twilio number, mix providers, cross connect, kyc, trade licence, compliance id, wallet, balance, password, vapi login, own number, switch provider',
    `**Why can't I buy a Maqsam number myself in ScalePods?**
Maqsam asks for your company's trade licence in the country of the number and has to switch on the line for Vapi, and it offers no way for other apps to do either. So you send us a request and we arrange it.

**Do I have to give you my Vapi login?**
No. We use the Vapi key you already connected in ScalePods. We never ask for passwords.

**How long does the Maqsam number take?**
It depends on Maqsam's checks. Send the request early and build your agent meanwhile. We e-mail you if we need anything.

**What do I send for the trade licence?**
A copy (PDF or photo) as a reply to our e-mail. Do not paste it into the form or a ticket.

**Can I use a Maqsam number I already have?**
No. Maqsam numbers are arranged by the ScalePods team from your trade licence, so send the request on the Maqsam card. If you already hold a Maqsam number, mention it in the notes or open a support ticket and we will see how to connect it.

**Why does ScalePods ask me to confirm my Dialnexa KYC?**
Dialnexa does not share KYC status with other apps, so only you can see it on their Phone Numbers page. Press **My KYC is approved** once it is.

**Why did buying a Dialnexa number fail?**
The message says why: KYC not approved, balance too low, monthly spend cap, or a compliance ID that Dialnexa support has to attach for Indian numbers. Fix it in Dialnexa and try again.

**Can I use Dialnexa agents with a Twilio or Maqsam number?**
Not yet. Mixing providers is planned. Today each country uses one setup.

**Who do I pay?**
Your ScalePods plan covers the platform. Vapi, Twilio, Maqsam and Dialnexa charge for their own services (minutes, numbers, wallet) separately.

**Where do I get help?**
At every step there is an **Ask ScalePods for help** button that opens a ticket with the step filled in. You can also ask the ScalePods AI chat.`),

  voice('dialnexa-voices-models', 'Dialnexa: choose the language, voice and AI model', 'The voice picker: language first, then voice cards, then the model. Filters, recommended tags, quick setups, and why there is no play button.', SETUP,
    'dialnexa voice, choose a voice for my dialnexa agent, dialnexa, choose voice, pick voice, select voice, voice for agent, voice, voices, model, llm, language, hindi, hinglish, english, accent, gender, filter, recommended, preview, listen, sample, play, audio, cards, quick setup, picker',
    `On the Dialnexa setup, **Step 2 of the agent builder** is one picker with three parts, in this order, so the voice and the model always fit the language:

1. **Language.** Pick the language the agent speaks, for example English, Hindi or Hinglish. The voice list below shows only voices that speak it. The language is also added to the agent's instructions, so the model and the voice agree.
2. **Voice.** Each voice is a card with its name, gender, accent and provider. Use the **search box** and the **gender, accent and provider** filters to narrow the list (24 voices per page). Cards tagged **Recommended** are the best two per gender for your language, with Indian accents first for Indian languages.
3. **AI model.** Cards for the models Dialnexa offers. **Recommended** is fast and low cost and suits most calls. **Best quality** handles harder conversations but is slower and costs more.

**Quick setup** buttons (English, Hindi, Hinglish) choose the language, a recommended voice and the recommended model in one click. You can change any of them afterwards.

**Why is there no play button to hear a voice?** Dialnexa's API gives us each voice's name, gender and accent, but no sample audio, so ScalePods cannot play one. Use the link on the picker to open Dialnexa and listen there, or press **Call me** after deploying to hear it on a real call. (Vapi voices on the other setups do have previews.)`),

  voice('dialnexa-numbers-countries', 'Dialnexa: buy a number in India or another country (no Twilio needed)', 'How the country list works, KYC for India, other countries, shared numbers, and what to do if the country list is empty.', SETUP,
    'dialnexa, number, buy, country, countries, dropdown, empty, india, other country, us, uk, uae, kyc, shared number, own number, twilio, search, local, mobile, toll-free',
    `**Number cost.** Pick a country and search; every number shows its list rate (monthly and setup) before you buy. The country box also shows Dialnexa's reference rental. The amount charged is the rental rate in your Dialnexa billing plan, in rupees, taken from your Dialnexa wallet, and it renews monthly. You can buy the number here, in ScalePods, and attach it to your agent. No Twilio is needed.

Dialnexa sells phone numbers itself, so on the India setup you **never need Twilio**. Using a Dialnexa agent with a Twilio or Maqsam number (or a Vapi agent with a Dialnexa number) is **not available yet**; each country uses one setup for now. In **Step 4, Get your phone number**:

1. Pick the **country**. The list comes live from Dialnexa's price list, with **India first**. Dialnexa also sells numbers in other countries, so you can buy one there if your leads are abroad.
2. Pick the **type** (mobile, local or toll-free) and, if you like, a city, then press **Search**.
3. Press **Buy** on the number you want. The price is charged to your **Dialnexa wallet**.

**KYC.** The KYC warning shows for **India**: Dialnexa has to approve your company before an Indian number can be bought. For other countries a blue note says rules differ by country and Dialnexa may ask for more documents. Do the KYC on Dialnexa's site (their Workspace settings → Telephony → KYC).

**Shared numbers can only call out.** If the agent should also answer calls, use your own number.

**The country list is empty, or only India shows.** ScalePods falls back to India and shows a message saying what Dialnexa answered (field names only, never your key). Check that the API key is correct and that your Dialnexa account is active, then press **Search** again. If it stays empty, press **Ask ScalePods for help**: the ticket includes the step.

**Buying failed.** The message says why: KYC not approved yet, balance too low, a monthly spend cap, or a compliance ID for Indian numbers that Dialnexa support must attach. Fix it in Dialnexa and try again. If Dialnexa's answer was lost, look at **Phone Numbers** in Dialnexa before buying again, so you are not charged twice.`),

  voice('dialnexa-call-data', 'Dialnexa: call data, transcripts and sentiment (the call data link)', 'How finished calls come back from Dialnexa, why transcripts can be missing, and the Set up call data button.', SETUP,
    'dialnexa, webhook, call data, transcript, summary, sentiment, analysis, post call, missing transcript, not coming, call data link, set up call data, APP_PUBLIC_URL, extracted data',
    `When a Dialnexa call ends, Dialnexa sends the result to ScalePods (a **webhook**). That is where the **transcript, summary and extracted answers** come from, and it is what feeds **sentiment and lead analysis** in your call logs.

**It sets itself up** when you connect your key (Setup → **Verify and connect**) and again when you press **Deploy to Dialnexa**. The Dialnexa setup card shows **Call data link is on** when it works.

**Transcripts or sentiment are missing**
- If you connected before the link existed, or removed the webhook in Dialnexa, press **Set up call data** on the Dialnexa setup card. It registers the link again.
- The link needs ScalePods to have a public https address. If the card says it could not set it up, ask ScalePods for help: the app address must be set on the server.
- Without the link ScalePods still follows each call by checking Dialnexa, so the call, its length and its cost appear, but **without a transcript**, and sentiment cannot be worked out.
- Calls nobody answered (no answer, busy, voicemail) are marked as such and are not analysed, because there is nothing to read.
- Dialnexa sends each call's data **once, with no retry**, so a call that ended while the link was down will keep no transcript. Fix the link first; later calls are fine.

Analysis uses your connected **AI key** (Anthropic or OpenAI), the same as on Vapi. Connect it in Setup or the call analysis step.`),

  voice('dialnexa-behaviour', 'Dialnexa: ring time, call length, silence and background sound', 'The ranges Dialnexa accepts for ringing, talking, silence and background sound, and what ScalePods does with other values.', SETUP,
    'dialnexa, schedule, calling hours, calling days, campaign schedule, work on dialnexa, ring, ring timeout, duration, max call duration, silence, hang up, end call on silence, background, office, sound, behaviour, range, limits, seconds, minutes',
    `The same behaviour settings exist on the Dialnexa setup as on Vapi, but Dialnexa accepts narrower ranges. ScalePods keeps your value inside what Dialnexa accepts, so a deploy never fails because of one number.

| Setting | What it does | Dialnexa range |
|---|---|---|
| Ring time | How long it rings before giving up | 10 to 60 seconds |
| Maximum call length | The agent ends the call at this length | 1 minute up to 60 minutes in ScalePods (Dialnexa allows up to 90) |
| End call on silence | Hangs up when nobody speaks for this long | 15 to 30 seconds. The slider shows this range on Dialnexa |
| Background sound | Sound behind the agent | **None** or **Office** |

On the **last step** of the agent builder, the cost card shows Dialnexa's **rupees per minute** (not Vapi and Twilio prices), and the number step explains that numbers are bought on Dialnexa, in India or other countries.

**Schedules and limits are the same.** Campaign days, hours and time zone, attempts per lead, follow-up days and every plan limit work as on Vapi. Two small differences: outside your incoming-call hours the agent is taken off the number, so no closed message is played; and calls at once are limited by your plan (4, 10, 25 or 50), with nothing to buy.`),

  voice('dialnexa-costs', 'Dialnexa: what each call costs, your balance and the cost cards', 'Per-call cost pulled live from Dialnexa, the wallet balance, spent, average per call, and how it shows for you and for ScalePods staff.', '/dashboard/voice/campaigns',
    'dialnexa, cost, costs, price, per call, per minute, rupees, inr, balance, wallet, spent, average, estimate, billing, how much, call cost, cost card',
    `**What Dialnexa charges, in short.** Everything comes from your one Dialnexa wallet in rupees. (1) **Number rental:** a monthly rental at the rate in your Dialnexa billing plan. Dialnexa lists a reference rental price per country, and each number in the search shows its list rate before you buy. (2) **Calls:** billed per minute by Dialnexa. Dialnexa shares no per-minute rate through its API, so ScalePods cannot quote it in advance; check your Dialnexa plan. After each call ScalePods reads the exact cost from Dialnexa and shows it in Costs. (3) KYC is done inside ScalePods and has no ScalePods charge.

Dialnexa bills in **rupees** from your own wallet, and it tells ScalePods exactly what each call cost, so Dialnexa costs are **measured, not estimated**.

**Where to see it**
- **Call logs / Costs:** each call shows its cost in ₹ and in dollars. ScalePods re-reads Dialnexa for calls with no cost yet and for calls from the last 24 hours, because Dialnexa can take a short while to finish billing a call.
- **Cost cards:** your **live wallet balance**, **spent in this period**, **average per call** and **per minute**.
- **Last step of the agent builder:** *Cost of this agent* with the measured ₹ and $ per minute from your own calls, the last call, and a note about number rent.

**Dollars** are shown at a fixed approximate rate (₹85 to $1 unless ScalePods changed it), so dollar figures are approximate. The rupee figure is exact.

**Number rent** is charged by Dialnexa to your wallet when you buy and renew a number. It is not part of the per-call cost.

**Your ScalePods plan** covers the platform and is separate from Dialnexa's charges.

**ScalePods staff** see the same cost cards for any workspace in the developer portal (Costs), including the Dialnexa balance, spent and per-call table.

If a call shows no cost, wait a minute and reload: Dialnexa had not finished billing it. If you connected no key, there is nothing to pull.`),

  voice('dialnexa-troubleshooting', 'Dialnexa: the guide does not move on, and other common problems', 'Verify and connect not advancing, empty country list, missing transcripts, failed purchase, and what to check first.', SETUP,
    'dialnexa, call does not start, not calling, deployed but no call, troubleshoot, not working, stuck, guide not moving, verify and connect, step not advancing, rejected, invalid key, 401, empty, error, fix, problem, step 7, step 9',
    `**I pasted the key, pressed Verify and connect, and the guide stays on the same step.**
The guide re-checks your accounts as soon as you connect, and again every few seconds. If it still does not move: reload the page once, then check that the Dialnexa card shows **connected** with the last four characters of your key. If it says **Dialnexa rejected the API key**, copy the key again from Dialnexa → **Settings → API Keys** (no spaces before or after). If it says the key was verified but **could not be saved**, try again and then ask ScalePods for help.

**The country list is empty.** See *Dialnexa: buy a number in India or another country*. India is the fallback.

**I have no transcripts.** See *Dialnexa: call data, transcripts and sentiment*. Press **Set up call data**.

**Buying a number fails.** KYC not approved, balance too low, spend cap, or compliance ID for Indian numbers. The message names which.

**The agent deploys but the call does not start.** Check that the agent has a number chosen, your Dialnexa **balance is above zero**, and, until KYC is approved, that you are calling your own registered phone.

**Test call works, campaign does not call.** Same checks as on the other setups: campaign is live, within calling days and hours, leads have valid phone numbers, and your plan limits are not reached. Open **My campaign is live but no calls are going out**.

**Cost shows ₹0 for a call.** Dialnexa finishes billing a little after the call. Reload after a minute.

At any step press **Ask ScalePods for help**: the ticket already knows which step you are on. Never put an API key or password in a ticket.`),

  voice('maqsam-rates', 'Gulf (Maqsam): calling rates per minute', 'The Maqsam rate table in your Maqsam panel, how to read it, what currency it is in, and how costs are estimated from it.', '/dashboard/voice/campaigns',
    'maqsam, rates, rate card, price, pricing, per minute, tariff, cost, calling rates, country, prefix, dial code, aed, usd, billing plan, how much, cheaper, outbound',
    `Maqsam charges per minute, and the price depends on the country and the **dial code (prefix)** you call. ScalePods shows Maqsam's rate sheet to you in two places on the Gulf setup:

- **Agent studio → Setup**, under step 3 (**Get your Maqsam number**), so you can see prices before you commit.
- **Costs**, under the Maqsam phone line card.

**How to read the table.** Each line is a country with its main dial code and rate per minute. Where a country has cheaper or dearer ranges (for example mobile prefixes), the **Range** column shows the lowest and highest. The **About** column shows the same rate in the other currency (UAE dirham or US dollar) at 3.6725 dirhams per dollar. Use the search box for a country name or a dial code such as 91 or 971.

Examples from the current sheet: UAE (971) 0.14, Saudi Arabia (966) 0.14, India (91) 0.0602 with some prefixes cheaper, United Kingdom (44) 0.05 per minute. The table on your screen is always the latest one.

**Currency.** The rate sheet does not state its currency. ScalePods shows it as **US dollars** unless the team has set it to dirhams, and the table header always says which. Your **Maqsam contract and invoice are the final word**.

**Estimated, not billed.** Maqsam does not share its bill with other apps, so ScalePods **estimates** each call from this table: the minutes talked times the rate for the country dialled (the longest matching dial code wins). For numbers the table does not list, your own **rate per minute** (set on the Maqsam card in Costs) is used instead. The sheet covers **outbound** calls; incoming calls on your Maqsam number are not on it, so they use your own rate if you set one.

**Who keeps it up to date?** ScalePods staff upload Maqsam's latest price list in the developer portal (**Maqsam rates**: PDF, Excel, CSV or JSON). The table then updates for everyone. If you think a rate is out of date, open a ticket.`),

  voice('maqsam-costs', 'Gulf (Maqsam): what calls cost and the Maqsam cost card', 'The Maqsam phone line card: estimated line cost, rent, minutes, and what is measured and what is estimated.', '/dashboard/voice/campaigns',
    'maqsam, cost, costs, vapi, estimate, rent, monthly rent, line cost, minutes, aed, dirham, how much, bill, who pays, invoice, per call',
    `On the Gulf (Maqsam) setup a call has two costs, paid to two companies:

| Part | Who bills | In ScalePods |
|---|---|---|
| AI agent (speech, model, voice) | **Vapi**, from your Vapi credits | **Measured** from Vapi for every call |
| Phone line (the minutes and the number) | **Maqsam** | **Estimated** from the Maqsam rate table |
| ScalePods plan | ScalePods | Your plan price. Same on every setup |

Maqsam also charges **$50 per month for each number**, asks for a **$300 monthly commitment** (unused money below $300 is lost; only the amount above carries forward), and adds **$0.02 per minute** for connecting the number to the voice agent. The estimate includes the $0.02. See the Maqsam pricing article.

The **Maqsam phone line** card in **Costs** shows:
- **Rate per minute** and **number rent per month** in dirhams. You can type your contract's numbers. They are used for any call whose country is not in the rate table, and for the monthly rent.
- **Estimated line cost in this period** in dollars and dirhams, the number of **talk minutes**, and how many calls were **priced from the rate table**.

Calls that nobody answered, and web test calls, add no phone minutes.

ScalePods staff see the same card for each workspace in the developer portal, read-only.

Your Maqsam invoice is always the real figure. The estimate is to help you plan, and it should be close if the rate table matches your contract.`),

  voice('reset-workspace', 'Erase everything and start fresh (reset your workspace)', 'What the reset removes, what it keeps, who can do it, and how the voice guide restarts.', '/dashboard/settings',
    'reset, erase, delete everything, start over, fresh, clean, wipe, remove data, remove api keys, new account, clear, danger zone, restart guide',
    `If you want the account to look brand new, go to **Settings → Danger zone → Erase everything and start fresh**, type **ERASE EVERYTHING** and confirm. Only the **workspace owner** can do this.

**What is erased**
- Voice: agents, campaigns, leads, calls, recordings, transcripts and analysis, numbers saved in ScalePods, and every saved key (**Vapi, Twilio, Dialnexa, Maqsam, AI keys**). The Dialnexa call data link is removed.
- Email: connected accounts, sequences, campaigns and their data.
- Knowledge base sources, Google Sheet links, settings and saved choices.
- The **voice guide starts again from the first question**, as for a new customer, for everyone in the workspace.

**What is kept**
- Your **plan, payments and invoices**, so you are not dropped to Free.
- Team members and invites, **support tickets** and audit records.

**Not touched:** assistants, numbers and accounts in your own Vapi, Twilio, Dialnexa or Maqsam accounts. Those stay there; delete them in those dashboards if you want them gone (and any numbers keep renting until you release them).

**This cannot be undone.** ScalePods staff can also reset a workspace for you from the developer portal if you ask in a ticket.`),

  voice('plans-all-setups', 'Plans and limits: the same on Twilio, Maqsam and Dialnexa', 'Which plan limits apply to the Vapi + Twilio, Vapi + Maqsam and Dialnexa setups. They are identical, only the phone company and costs differ.', '/dashboard/billing',
    'plan, plans, limits, free, basic, growth, enterprise, dialnexa, maqsam, twilio, same, difference, features, compare, upgrade, restrictions, agents, campaigns, calls',
    `**Your ScalePods plan limits are exactly the same on all three setups** (Vapi + Twilio, Vapi + Maqsam, Dialnexa). Agents, campaigns, outgoing and incoming call allowances, leads, test calls, follow-up sequence, knowledge sources, transfers and Ask AI uses are counted and enforced the same way, whichever telephony you use. See **Voice limits by ScalePods plan** for the full table.

| | Free | Basic | Growth | Enterprise |
|---|---|---|---|---|
| Outgoing AI calls | 100 in total | 1,200/month | 30,000/month | 150,000/month |
| Incoming AI calls | 100 in total | 1,200/month | 30,000/month | 150,000/month |
| Voice agents | 2 | 6 | 30 | Unlimited |
| Campaigns | 1 in total | 3 | 15 | Unlimited |
| Test calls | 10 | Unlimited | Unlimited | Unlimited |
| Calls per lead / follow-up window | 3 / 7 days | 6 / 14 days | 12 / 30 days | 30 / 60 days |
| Transfer to a human | No | Yes | Yes | Yes |
| Calls at once on Dialnexa (ceiling) | 4 | 10 | 25 | 50 |

On Vapi setups, calls at once follow the lines you buy on Vapi (everyone starts at 4). On Dialnexa there is nothing to buy, so the plan sets the ceiling shown above.

**What differs by setup is not your plan, but the provider:**
- **Who bills the calls:** Twilio and Vapi (US, UK, other), Maqsam and Vapi (Gulf), or Dialnexa's rupee wallet (India).
- **Phone numbers:** bought by you in ScalePods (Twilio, Dialnexa) or arranged by ScalePods (Maqsam).
- **Dialnexa details:** narrower ranges for ring time, silence and call length, no custom background sounds beyond None and Office, no voice sample playback, and calls at once are set by your plan instead of lines bought elsewhere.

When you reach a limit, the page says which one and offers an upgrade. Upgrading changes your limits straight away on every setup.`),
];

/**
 * Voice calling knowledge for ScalePods AI and the Help Center.
 *
 * App steps and limits come from this repository (voice panel, plan-limits.ts, the setup guide); Vapi and
 * Twilio basics are summarised from docs.vapi.ai and twilio.com/docs (checked December 2026). Each entry is
 * also seeded into `public.help_articles` (scripts/seed-help-articles.ts), where a published row with the
 * same slug replaces this one, so wording can be edited in Supabase without a deploy.
 */
import type { HelpKbArticle } from '@/lib/ai/kb/articles';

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
11. In the campaign, **Download template**.
12. Fill one lead per row, phone with + and country code.
13. Upload the file and check the column matching.
14. Press **Launch**.
15. Watch the live cards.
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
    'twilio, account sid, auth token, trial, upgrade, verified number, not verified, unverified, authentication failed, 20003, connect',
    `1. Sign up at https://www.twilio.com/try-twilio and verify your e-mail and phone.
2. On the Twilio Console home page copy the **Account SID** (starts with AC) and **Auth Token**.
3. Paste both in ScalePods **Agent studio → Setup**.
4. **Upgrade** the account in Twilio Billing and add a card. Turning on auto-recharge there is recommended.

**Trial limits:** a trial lasts 30 days, can only call **verified** numbers (up to 5), is limited to your sign-up country and has a limited number of free call minutes. Upgrade before real campaigns.

**"Authentication failed" (error 20003):** the SID and token don't match, or the token was rotated. Copy both again.

More: https://www.twilio.com/docs/usage/trials`),

  voice('phone-numbers', 'Get, import, assign and release phone numbers', 'Buy a number, use one you already have, attach it to an agent, or give it back.', SETUP,
    'phone number, buy number, import, caller id, release, delete number, rent, assign, inbound, plivo, sip, exotel',
    `Open **Agent studio → Phone numbers**.

- **Buy:** choose a country and number. It is bought on your Twilio account and added to Vapi automatically. Numbers that need documents show "address required".
- **Already own a Twilio number:** import it; it appears once Twilio is connected.
- **Other carriers** (Plivo, Exotel, your own PBX): set them up with Vapi's SIP trunk.
- **Assign:** pick the number in the agent's **Phone number** step, then Deploy. That agent calls from it and answers it. A number attached elsewhere moves when you deploy.
- **Release:** gives the number back to Twilio and removes it from Vapi. Monthly rental stops, charges already made are not refunded, and you may not get the same number back.

The number of phone numbers depends on your plan.`),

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
3. **Prompt & knowledge:** write the instructions (or use "Ask AI") and add at least one knowledge source.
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

"Ask AI to write or update the prompt" drafts it from your basics, variables and knowledge (paid plans). Test with real calls and change one thing at a time.

More: https://docs.vapi.ai/prompting-guide`),

  voice('variables', 'Use variables like {{first_name}} to personalise calls', 'Placeholders are filled from each lead row in your campaign sheet.', SETUP,
    'variables, placeholders, personalise, first_name, city, custom field, blank, column, merge',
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

If the agent answers wrongly, add an FAQ with the exact question and answer. The number of sources depends on your plan.`),

  voice('voices-languages', 'Choose a voice and language', 'Voice providers, previews, Hindi and other languages, sounding natural.', SETUP,
    'voice, language, hindi, hinglish, accent, elevenlabs, deepgram, cartesia, azure, preview, sounds robotic, male, female',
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
- **Transfer:** sends the caller to a person's number.
- **Model and creativity:** lower creativity is more consistent.

**Slow or long pauses:** shorten the prompt, pick a faster model, and test again.

Model, creativity, interruption, background sound and transfer need a paid plan.`),

  voice('test-call', 'Test your agent before calling real leads', 'Place a test call to your own phone and check the result.', SETUP,
    'test call, call me, trial, verify, listen, check, sample, before launch',
    `1. Press **Deploy to Vapi**.
2. In **Deploy & test**, enter your number with + and country code and press **Call me**. It behaves exactly like a campaign call.
3. Then check the recording, transcript and analysis in **Call logs**.

Try interrupting, asking a price, saying "not interested" and staying silent. On a Twilio trial your number must be verified first. The Free plan includes 10 test calls; paid plans are unlimited.`),

  voice('call-analysis', 'Call analysis, lead stages and hot-lead alerts', 'How calls are judged, how to choose stages, and how to get e-mails or webhooks.', SETUP,
    'analysis, sentiment, lead status, stage, preset, hot lead, interested lead, notify me, notification, alert, email alert, webhook, crm, zapier, positive, note, ai key',
    `After every call AI reads the transcript and gives a **sentiment**, a **lead stage** and a **short note**, using your own Anthropic or OpenAI key.

- In the **Call analysis** step pick a preset for your business (B2B sales, real estate, recruiting, collections, appointments, insurance, loans, admissions, healthcare and more) or "Build your own". Every preset handles voicemail, AI screeners, gatekeepers, no answer, wrong numbers and do-not-call.
- **E-mail alerts:** add addresses and choose the stages that send one.
- **Webhooks:** send positive calls, or every analysed call, to Slack, Zapier, Make or your CRM.

Your own stages and e-mail alerts, and webhooks, need the Growth plan or higher. Change settings, then Deploy again.`),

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

Attempts per lead and campaigns at once depend on your plan.`),

  voice('leads-upload', 'Prepare and upload your leads', 'The template, phone number format, Excel and Google Sheets problems.', CAMPAIGNS,
    'leads, upload, csv, excel, template, column mapping, invalid number, e.164, 9.19e+11, google sheets, import, duplicate, country code',
    `1. Use the campaign's **Download template**; it matches your agent's variables.
2. One lead per row.
3. Phone numbers need **+ and the country code**, no spaces: +919373329763, +14155550123.
4. Upload, then check the column matching.

- Excel showing 9.19E+11 has lost digits: use the template, where the phone column is text.
- Google Sheets: **File → Download → Excel (.xlsx)**.
- Numbers without + can get a country code from "Country for numbers without +".
- Re-uploading does not overwrite existing leads.`),

  voice('contacted-rules', 'Why a lead was or was not called again', 'What counts as a real conversation, voicemail, screeners and do-not-call.', CAMPAIGNS,
    'contacted, not called again, voicemail, gatekeeper, screener, retry, stop, do not call, dnd, answered',
    `- A real conversation longer than about 18 seconds marks the lead **contacted**; they are not called again.
- **Voicemail, gatekeepers and AI call screeners** don't count as picked up (configurable in Call analysis → "Calls that don't count as picked up"), so the lead stays in the queue.
- No answer keeps the lead in the queue until attempts run out.
- A **do-not-call** request stops further calls.`),

  voice('not-calling', 'My campaign is live but no calls are going out', 'Checklist for calls that never start.', CAMPAIGNS,
    'not calling, no calls, stuck, queued, not working, not starting, campaign live, troubleshoot',
    `Check in this order:
1. Is it inside the campaign's **calling days and hours** in its **time zone**?
2. Is the campaign launched (not paused), with leads that are not already contacted or out of attempts?
3. Is the agent **deployed**, with a phone number?
4. Does Vapi have **credits** and a working card?
5. Is Twilio **upgraded**? Trial accounts only call verified numbers.
6. Is the destination country allowed in Twilio **Geo permissions**?
7. Have you reached your plan's call or daily limit?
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
    'concurrency, call lines, simultaneous, parallel, at once, speed, more calls, reserved concurrency, buy lines',
    `One **line** is one call at a time, shared by all campaigns and incoming calls. The limit is the lower of your ScalePods plan and what your Vapi account allows.

To buy more, use "How many calls at the same time?" on the campaign screen. It points you to Vapi: **Settings → Billing & Add-Ons → Reserved concurrency (call lines)**. Vapi shows the exact charge before you pay. ScalePods checks on the next calls and lowers the setting if Vapi does not show the lines.

More: https://docs.vapi.ai/billing/purchase-call-concurrency`),

  voice('results', 'Call logs, recordings, transcripts and analytics', 'Where to read what happened on each call.', LOGS,
    'logs, recording, transcript, history, analytics, report, answer rate, outcome, listen, automation runs',
    `- **Call logs:** every campaign and test call, with outcome, sentiment, note, transcript and recording.
- **Campaign page:** live status; open a lead to see each attempt.
- **Voice analytics:** calls placed and connected, outcomes, answer rate, best hours and cost.
- **Automation runs:** what the scheduler and call analysis did, useful when something fails.`),

  voice('costs', 'What calls cost, roughly', 'Vapi minutes, Twilio minutes, number rent and analysis. Estimates, not quotes.', '/dashboard/voice/setup',
    'cost, price, how much, expensive, per minute, charges, budget, billing',
    `Approximate figures; providers bill you directly and prices change.
- **Vapi**, all-in per connected minute: about $0.08–0.15.
- **Twilio** outbound per minute: US/Canada about $0.014, UK $0.02, Australia $0.04, India $0.045, UAE $0.12.
- **Phone number:** about $1.15 per month for a US number; other countries differ.
- **Call analysis:** a fraction of a cent to a few cents per answered call, depending on the model.

Example: 100 answered two-minute US calls is roughly $19–33 for Vapi and Twilio. Check https://vapi.ai/pricing and https://www.twilio.com/voice/pricing`),

  voice('plans', 'Voice limits by ScalePods plan', 'Leads, calls, attempts, lines, agents, numbers and features per plan.', '/dashboard/billing',
    'plan, limit, upgrade, free, basic, growth, enterprise, quota, how many, locked',
    `| | Free | Basic | Growth | Enterprise |
|---|---|---|---|---|
| Campaigns | 1 total | 3 at once | 15 at once | Unlimited |
| Leads | 100 total | 1,000/month | 5,000/month | 25,000/month |
| Calls | 100 total | 3,000/month | 30,000/month | 150,000/month |
| Attempts per lead | 1 | 3 | 6 | 10 |
| Calls at once | 1 | 4 | 10 | 30 |
| Agents / numbers | 1 / 1 | 2 / 1 | 5 / 5 | 25 / 25 |
| Knowledge sources | 1 | 10 | 50 | Unlimited |

Advanced behaviour settings need Basic or higher. Custom analysis stages, e-mail alerts, webhooks and agent import need Growth or higher.`),

  voice('security-support', 'Keeping keys safe and getting human help', 'What to share, what never to share, and how to open a ticket.', '/dashboard/support',
    'support, ticket, human, help, contact, security, api key, password, stuck',
    `Paste API keys only into ScalePods' own key fields, never into chat or tickets. If a key was exposed, create a new one in Vapi, Twilio or your AI provider and reconnect.

For help, ask ScalePods AI to open a ticket, or go to **Help & Support**. Include the campaign or agent name, the time of the call and the exact error text.`),
];

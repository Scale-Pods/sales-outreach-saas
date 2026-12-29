/**
 * WhatsApp guides, read by the Help Center (/help), the Help & support page and ScalePods AI, so all
 * three answer from the same words.
 *
 * App screens and steps come from this repository (components/whatsapp, lib/whatsapp). Meta's rules,
 * limits and prices come from Meta's developer documentation, checked 26 December 2026. Meta changes
 * them often: when you update a figure here, update the "checked" date too. A published row with the
 * same slug in public.help_articles replaces an article without a deploy.
 */
import type { HelpKbArticle } from '@/lib/ai/kb/articles';

const HOME = '/dashboard/whatsapp';
const SETTINGS = '/dashboard/whatsapp/settings';
const CAMPAIGNS = '/dashboard/whatsapp/campaigns';
const CHATS = '/dashboard/whatsapp/messages';
const ANALYTICS = '/dashboard/whatsapp/analytics';

const CONNECTION = `[WhatsApp settings, Connection](${SETTINGS}#connection)`;
const TEMPLATES = `[WhatsApp settings, Templates](${SETTINGS}#templates)`;
const KNOWS = `[WhatsApp settings, What the AI knows](${SETTINGS}#kb)`;
const AI_REPLIES = `[WhatsApp settings, AI replies](${SETTINGS}#ai)`;
const ALERTS = `[WhatsApp settings, Alerts](${SETTINGS}#alerts)`;

/** Meta's pages the figures were read from. */
const META = 'https://developers.facebook.com/documentation/business-messaging/whatsapp';
const CHECKED = 'Meta changes these rules from time to time. Checked against Meta’s documentation on 26 December 2026.';

export const WHATSAPP_CATEGORY = 'whatsapp';

const wa = (slug: string, title: string, summary: string, app_route: string, tags: string, content_md: string): HelpKbArticle => ({
  slug: `whatsapp-${slug}`,
  title,
  category: WHATSAPP_CATEGORY,
  summary,
  app_route,
  tags: ['whatsapp', ...tags.split(',').map((t) => t.trim())],
  is_published: true,
  content_md,
});

/* ───────────────────────── Set up ───────────────────────── */

const SETUP = [
  wa('start-here', 'WhatsApp in ScalePods: how it works and where to start', 'The words Meta uses, the order to set things up in, and what each part is for.', HOME,
    'getting started, overview, beginner, how it works, setup order, business api, cloud api, waba, business portfolio, 24 hour window, template',
    `## How it works
ScalePods sends and receives messages through Meta's **WhatsApp Business Platform** (Meta's Cloud API). Your business connects its own number once, and campaigns, replies and AI answers all go through it.

## The words you will meet
- **Meta Business Suite**: Meta's website (business.facebook.com) where you manage your business.
- **Business portfolio**: your business's account at Meta. It owns your pages, apps and WhatsApp accounts.
- **WhatsApp Manager**: the part of Meta Business Suite for numbers, templates, limits and quality.
- **WhatsApp Business Account**: holds your templates and billing. Meta's newer pages also call it a messaging account.
- **Template**: a message Meta approves in advance. You need one to write to someone first.
- **24-hour window**: after a person writes to you, you can reply in your own words for 24 hours.
- **Meta for Developers**: for programmers. You don't need it to use WhatsApp in ScalePods.

## Set up in this order
1. Get a phone number that is not being used on the WhatsApp or WhatsApp Business app.
2. Press **Connect with Meta** in ${CONNECTION}.
3. Add a payment method on Meta.
4. Verify your business on Meta (not needed to start, but it raises your limits).
5. Get at least one template approved in ${TEMPLATES}.
6. Add leads with a WhatsApp number.
7. Send a test to your own phone, then start a [campaign](${CAMPAIGNS}).

To send campaigns you need a connected number, a payment method and an approved template. The [WhatsApp overview](${HOME}) shows a checklist that ticks each step as you finish it.

## Learn more
- [Connect your WhatsApp number](/help/whatsapp-connect-number)
- [Templates step by step](/help/whatsapp-create-template)
- [Why messages fail](/help/whatsapp-messages-failing)`),

  wa('go-live', 'From no number to a live campaign: the whole path', 'Every step in order, how long each takes and what to have ready.', HOME,
    'go live, setup guide, start to finish, checklist, first campaign, step by step, how long, what do i need, new user',
    `## Have ready
- A phone number that can get an SMS or a call and is not on the WhatsApp or WhatsApp Business app.
- Your own Facebook login, and your business's legal name, website and address.
- A Visa or Mastercard card for Meta's charges.
- A list of phone numbers with country codes, from people who expect to hear from you.

## The path
| Step | Where | Your time | Waiting |
|---|---|---|---|
| 1. [Connect your number](/help/whatsapp-connect-number) | ${CONNECTION} | about 10 minutes | about 2 minutes |
| 2. [Add a payment card](/help/whatsapp-billing) | ${CONNECTION} | 3 minutes | none |
| 3. [Verify your business](/help/whatsapp-business-verification) (optional) | ${CONNECTION} | 10 minutes | often a few working days, sometimes up to two weeks |
| 4. [Create a template](/help/whatsapp-create-template) | ${TEMPLATES} | 5 minutes | none |
| 5. Meta approves it | ${TEMPLATES} | none | usually minutes, up to 24 hours |
| 6. Add your people | [Campaigns](${CAMPAIGNS}), New campaign, Leads & data | 3 minutes | none |
| 7. [Build the campaign](/help/whatsapp-campaign-editor) | [Campaigns](${CAMPAIGNS}) | 8 minutes | none |
| 8. Test and start | [Campaigns](${CAMPAIGNS}) | 3 minutes | your sending hours |
| 9. Answer replies | [Conversations](${CHATS}) | as they come | none |

**Setup guide** at the top of any WhatsApp page walks you through the same steps and points at each button.

## Before you press Start, check
- The number shows **Live** and a payment method is **Added**.
- The template is **Approved**.
- A test on your own phone reads well.
- The campaign has leads, and the days, hours and daily limit are what you want.
- You have decided who answers replies.`),

  wa('navigation', 'Finding your way around WhatsApp in ScalePods', 'Every WhatsApp screen and tab, what you do there, and who can change what.', HOME,
    'navigation, where is, menu, screens, pages, tabs, overview, conversations, campaigns, analytics, settings, permissions, owner, admin, find',
    `## The five pages (left menu, under WhatsApp)
| Page | What you do there |
|---|---|
| [Overview](${HOME}) | See what needs you, the latest numbers, chats waiting for a reply and the setup checklist |
| [Conversations](${CHATS}) | Read chats, reply, send a template, take over from the AI, add labels and notes |
| [Campaigns](${CAMPAIGNS}) | Create sequences of templates, add leads, start, pause and see who failed and why |
| [Analytics](${ANALYTICS}) | Sent, delivered, read, replies and failure reasons, by campaign and date |
| [Settings](${SETTINGS}) | Everything set up once, in the tabs below |

## Settings tabs
| Tab | What is there |
|---|---|
| ${CONNECTION} | Your numbers, status, quality rating, daily limit, verification, payment method and sending rules |
| ${TEMPLATES} | Your templates, their status, and the template builder |
| ${KNOWS} | Company brief, FAQ answers and documents the AI may use |
| ${AI_REPLIES} | Who the AI replies as, its instructions, reply rules, office hours and limits, and a test chat |
| ${ALERTS} | Which replies send an email alert, and to whom |

## Common jobs
- **Connect or repair a number**: Settings, Connection.
- **See why a template was rejected**: Settings, Templates. The reason is on the template.
- **See why leads failed**: Campaigns, then **See why** under Failed on the campaign.
- **Stop the AI for one person**: open the chat in Conversations and take over.
- **Upload leads**: inside the campaign editor, or **Import leads** on the Campaigns page. Leads are shared by email, WhatsApp and voice.

## Who can change things
Only the workspace **owner or an admin** can connect or disconnect a number, create or edit templates, change sending rules and change what the AI knows.`),

  wa('meta-account', 'Creating your Meta accounts (Business Suite, WhatsApp account, developer account)', 'Which Meta accounts you need, how they fit together, and when you need a developer account.', SETTINGS,
    'new meta account, create meta account, facebook account, business manager, business suite, business portfolio, developer account, meta for developers, app, whatsapp manager',
    `## What you actually need
To use WhatsApp in ScalePods you need:
- A personal **Facebook or Meta login** to sign in with.
- A **business portfolio** in Meta Business Suite.
- A **WhatsApp Business Account** with your phone number in it.

You don't have to build these by hand. The **Connect with Meta** window in ${CONNECTION} lets you pick an existing portfolio and account, or create new ones as you go.

## If you want to create the portfolio first
1. Sign in to Facebook with your own account, using your real name. Don't create a second profile for the business.
2. Go to business.facebook.com and create a business portfolio with your business's legal name and work email.
3. In the business settings, add your website and address, and add a second admin so you are never locked out.
4. Turn on two-factor authentication for every admin.

## Where things are on Meta
- **Meta Business Suite** (business.facebook.com): portfolio settings, people, Security Center, Business Support Home.
- **WhatsApp Manager**: phone numbers, display name, templates, messaging limit, quality rating.
- **Billing & payments**: your WhatsApp payment method and invoices.
- **Meta for Developers** (developers.facebook.com): apps and API keys.

## Do you need a developer account?
**No**, not for ScalePods. It is only for businesses that build their own connection to WhatsApp. If you do:
1. Register as a developer at developers.facebook.com with your Facebook account.
2. Create an app and choose the WhatsApp use case.
3. Connect or create a WhatsApp account, test with Meta's test number, set up a webhook and create a permanent token with a system user.

Don't connect the same number to ScalePods and your own app: replies can only go to one of them.

## Keep it safe
Never share your Facebook password or a verification code with anyone, including anyone who says they are from support.

Meta's guide: [Get started](${META}/get-started)

${CHECKED}`),

  wa('business-verification', 'Meta business verification', 'What it unlocks, how to do it, what to prepare and what to check if it is rejected.', SETTINGS,
    'business verification, verify business, security center, documents, legal name, gst, certificate, rejected verification, pending, unverified',
    `## Do you need it?
You can connect a number and send templates without it. Verification matters because it can:
- Raise your messaging limit from **250** to **2,000** people a day (one of the ways to get there).
- Raise your template limit from 250 to as many as 6,000, once a number also has an approved display name.
- Raise your phone number limit from 2 to up to 20.
- Let you apply for the blue tick (Official Business Account).

## How to do it
1. In ${CONNECTION}, press **Verify now** next to Business verification. This opens Meta's Security Center.
2. Sign in with an admin of the business portfolio.
3. Choose **Start verification**.
4. Enter the legal business name, address, phone number and website.
5. Upload the documents Meta asks for and confirm by the method it offers (for example a code by email or phone).
6. Back in ScalePods, press **Check again** to read the latest status.

## Before you submit, check
- The business name is exactly the one on your official documents.
- The address and phone number match those documents.
- Your website opens, shows the business name and belongs to you.
- Documents are current, complete (all corners visible) and readable.

Meta shows the accepted documents for your country on the upload screen. ScalePods can't see or submit them for you.

## Status in ScalePods
- **Not submitted / Not verified**: nothing is being reviewed.
- **Pending**: Meta is reviewing. There is nothing to do.
- **Verified**: done.
- **Rejected / Failed**: open Security Center to read Meta's reason, fix it and submit again.

## How long it takes
Often a few working days. Meta does not promise a fixed time.

${CHECKED} Meta's Help Center article with the accepted document list could not be read automatically, so go by the list on Meta's upload screen.`),

  wa('connect-number', 'Connecting your WhatsApp Business number', 'Which numbers work, the steps of Connect with Meta, what the progress list means, and using several numbers.', SETTINGS,
    'connect phone number, add number, embedded signup, connect with meta, existing number, whatsapp app, landline, toll free, multiple numbers, disconnect',
    `## Which number can you use?
- It belongs to your business and has a country code.
- It can receive an **SMS or a voice call** for the code. A landline can work by voice call. Short codes don't work.
- It is **not in use on the WhatsApp or WhatsApp Business app**. To use such a number, first delete that WhatsApp account in the app (Settings, Account, Delete account). You lose the app's chat history, and the number can no longer be used in the app.
- No other ScalePods tool or other company's system is using it for WhatsApp.

A separate new number is the safest choice for sales outreach.

## Connect
1. Open ${CONNECTION}. You need to be the workspace owner or an admin.
2. Allow pop-ups for ScalePods, then press **Connect with Meta**.
3. Sign in with Facebook in Meta's window.
4. Choose or create your business portfolio and WhatsApp account.
5. Set the display name and add the phone number, then enter the code Meta sends by SMS or call.
6. Finish every screen in the window. Closing it early loses the choice of number.

## What happens next
ScalePods finishes the setup, usually within 2 minutes. You can leave the page. It shows: checking the number, linking your account, registering the number, pointing replies at ScalePods, checking billing, saving, and adding the sales templates.

## After connecting
- The number shows **Live** or **Needs attention**. Press **Check now** to read Meta's latest status, or **Repair** if replies stopped arriving.
- Add a **payment method** so paid messages can be delivered.
- ScalePods adds three starter templates and sends them to Meta for review.

## More than one number
Press **Connect another**. One number is the **default**, a campaign can pick its own, and replies go out from the number each person wrote to. Meta's daily limit is shared by all numbers in your business portfolio.

## Before you connect a number
Without your own number, one-to-one messages go from a shared ScalePods line, and replies to that line don't show in your Conversations. Connect your own number before running outreach.

## Disconnect
**Disconnect** stops WhatsApp campaigns sending from that number.

${CHECKED} Meta's guide: [Business phone numbers](${META}/business-phone-numbers/phone-numbers)`),

  wa('phone-verification', 'Verifying your phone number, display name, PIN and blue tick', 'The code by SMS or call, when it does not arrive, display name review, the two-step PIN and Official Business Accounts.', SETTINGS,
    'verify phone number, otp, verification code, code not received, sms, voice call, display name, name rejected, two step verification, pin, green tick, blue tick, official business account',
    `## Verify the number
Meta sends a code by **SMS or voice call** while you add the number in the Connect with Meta window. Enter it there. Never send that code to anyone.

## The code doesn't arrive
- Check the country code and number.
- Choose **voice call** instead of SMS. Landlines and many virtual numbers only work by call.
- Make sure the phone has signal, international calls and texts are not blocked, and no menu (IVR) answers the call.
- Wait for the timer before asking again. Too many tries block new codes for a while.
- If the number is still on a WhatsApp app, delete that account first.

## Display name
This is the business name people see. Meta checks it against its display name guidelines.
- Use your real business or brand name, the same way your website shows it.
- A rejected name shows as declined in WhatsApp Manager. Edit it to match your brand, or appeal through Meta support.
- To change it: WhatsApp Manager, Account tools, Phone numbers, your number, Profile, Display name, Edit. Meta allows 10 changes in 30 days.
- After an approved change the number must be registered again within 14 days. Ask ScalePods support if your new name doesn't show.

## Two-step verification PIN
Every Cloud API number has a 6-digit PIN. If your number already had one, registering can fail with a PIN error (133005). Turn two-step verification off for the number in WhatsApp Manager (Meta emails a link), then connect again.

## Blue tick (Official Business Account)
It is separate from business verification. Meta asks for all of these:
- At least 30 days on the WhatsApp Business Platform.
- A verified business portfolio.
- Two-step verification on and an approved display name.
- Following WhatsApp's messaging policy.

Apply in WhatsApp Manager under the number's Profile. Meeting the requirements does not guarantee approval, and after a refusal you wait 30 days to ask again.

${CHECKED} Meta's guides: [Display names](${META}/display-names), [Official Business Accounts](${META}/official-business-accounts/)`),

  wa('billing', 'What WhatsApp costs and adding a payment method', 'Meta bills you for messages: what is charged, what is free, and how to add a card.', SETTINGS,
    'payment method, billing, card, price, pricing, cost, charges, free messages, service messages, meta invoice, ai credits',
    `## Who bills what
- **Meta** charges your business directly for WhatsApp messages. The card goes on Meta's page, not in ScalePods.
- **ScalePods** charges your plan, and AI features use your workspace's AI credits.

## Add a payment method
1. In ${CONNECTION}, press **Add payment method**.
2. In Meta's Billing & payments, pick your WhatsApp account, add the card and save.
3. Come back and press **Check again**. If Meta's log is slow, **I've added it** marks it done.

"Payment configurations" in WhatsApp Manager is something else (taking payments from customers in India). You don't need it.

## What Meta charges for
Meta charges per **delivered** message, by category and the recipient's country.
| Message | Charged? |
|---|---|
| Marketing template | Yes |
| Utility template | Yes, also inside the 24-hour window (since 1 October 2026) |
| Authentication template | Yes |
| Your own reply or AI reply within 24 hours (service message) | First 1,000 per number each month free, then charged (since 1 October 2026) |
| Messages people send you | No |

If a person came from a **Click to WhatsApp ad** and you reply, Meta doesn't charge for messages to them for up to 7 days.

Without a payment method, template messages can't be paid for and replies stop after the free allowance.

## Rates
Rates differ by country and change on the first day of a quarter. Check Meta's current rate card: [Pricing](${META}/pricing).

${CHECKED}`),
];

/* ───────────────────────── Templates ───────────────────────── */

const TEMPLATE_GUIDES = [
  wa('create-template', 'Creating a template and reading its status', 'Build a message in ScalePods, send it to Meta, and what each status means.', `${SETTINGS}`,
    'create template, new template, message template, template builder, template status, pending, approved, in review, default templates, sales_, variables, edit template',
    `## When you need a template
To write to someone **first**, or more than 24 hours after their last message. Inside the 24 hours you can type freely.

## Create one
1. Open ${TEMPLATES} and go to **Create template**.
2. Choose the category (Marketing, Utility or Authentication) and the kind of message.
3. Give it a name and language. Names use small letters, numbers and _. ScalePods adds **sales_** in front.
4. Write the header (optional), body, footer (optional) and buttons.
5. Add variables like {{1}} where each lead's detail goes. Give a **sample** for each one, using made-up details, and choose which lead column fills it.
6. Check the preview. **Check my message with AI** gives a second opinion (Meta still decides).
7. Press **Submit for review**.

## Starter templates
**Add default templates** creates an introduction and a follow-up (Marketing) and a meeting reminder (Utility).

## Made it in WhatsApp Manager?
ScalePods shows templates whose names start with **sales_**. Press **Check status** to bring them in. Catalog and carousel templates can't be built in ScalePods.

## Statuses
| Status | Meaning |
|---|---|
| In review | Meta is checking it, usually within 24 hours. ScalePods re-checks every 5 minutes |
| Approved | Ready to use |
| Rejected | Read the reason on the template, then fix it |
| Paused | Meta stopped it for a while after negative feedback or low reading |
| Disabled | Meta stopped it after repeated problems |
| In appeal | Meta is looking at your appeal |
| Not created | A starter template that isn't on this number yet |

Templates belong to a WhatsApp Business Account. With several numbers, pick the number at the top of the Templates tab.`),

  wa('marketing-vs-utility', 'Marketing, Utility or Authentication: which template to use', 'What belongs in each category, why Meta moves templates to Marketing, and how to appeal.', `${SETTINGS}`,
    'marketing template, utility template, authentication template, otp template, category, recategorised, changed to marketing, which category, appeal category',
    `## In short
| Category | Use it for | Example |
|---|---|---|
| **Marketing** | Introductions, follow-ups, offers, event invites, news, re-engagement | "Hi Priya, we have new demo slots next week. Would you like one?" |
| **Utility** | Something the person asked for or needs about their own order, booking, account or payment. No selling | "Hi Priya, your meeting is confirmed for Tuesday at 11:00." |
| **Authentication** | One-time passcodes only | "123456 is your verification code." |

**Cold outreach and sales follow-ups are Marketing.** So is anything that mixes an update with an offer, or is unclear (only a greeting, or only a variable).

## A good Utility template
- Refers to a real thing the person did: an order, a booking, an account, an enquiry.
- Has no offer, discount, upsell or "check out our new...".
- A feedback request must be about a specific order or conversation.

## Meta moved my template to Marketing
Meta decides the category. It approves a promotional "utility" template as Marketing, and it reviews approved templates again from time to time. Marketing is priced differently and has a per-person limit.

To disagree: WhatsApp Manager, Business Support, Template Category Updates, **Request Review** (within 60 days). Or edit the wording so it clearly is utility.

## Don't try to pass marketing off as utility
Doing it repeatedly can lead to a warning, a cap on utility messages (error 131064, at least 7 days), or all your utility templates being turned into marketing for 7 to 30 days.

## Authentication templates
Meta fixes the wording: no links, media or emojis, and codes up to 15 characters. They can't be used in ScalePods campaigns, because a code is made for one person at one moment.

${CHECKED} Meta's guide: [Template categorization](${META}/templates/template-categorization)`),

  wa('template-rules', 'Template rules and limits', 'Character limits, variables, buttons, media, editing, deleting and how long Meta tries to deliver.', `${SETTINGS}`,
    'template constraints, character limit, body length, header, footer, buttons, variables, media size, image, video, pdf, edit limit, delete template, template name, validity period, ttl, language',
    `## Lengths
| Part | Limit |
|---|---|
| Name | 512 characters: small letters, numbers, _ |
| Header text | 60 characters, one variable, no formatting |
| Body | 1,024 characters (600 for a limited-time offer) |
| Footer | 60 characters, no variables |
| Button text | 40 in the editor; keep to 25 to be safe |

## Variables
- Numbered in order: {{1}}, {{2}}, {{3}}. Or named, like {{first_name}}.
- Not at the very start or end of the body.
- Not too many for the amount of text.
- Each needs a sample. A sample has no line breaks or long runs of spaces.

## Buttons
Up to 10 in total: at most 2 website links, 1 call-a-number and 1 copy-code. More than 3 show as a list. A website link takes one variable, only at the very end.

## Header media
| Type | Accepted |
|---|---|
| Image | JPG or PNG, up to 5 MB |
| Video | MP4 or 3GP, up to 16 MB |
| Document | PDF, up to 16 MB |

A media header made outside ScalePods has no file here to send. Build that template in ScalePods for campaigns.

## Editing
- Only approved, rejected or paused templates can be edited.
- Approved: once in 24 hours and 10 times in 30 days, and the category can't change.
- Rejected or paused: as often as you like.
- An edit is reviewed again.

## Deleting and names
You can't reuse the name of a deleted approved template for 30 days. Deleting by name removes every language. Delete in WhatsApp Manager.

## How many
250 templates for an unverified business, up to 6,000 once verified with an approved display name. Up to 100 new templates an hour.

## How long Meta keeps trying (validity period)
| Category | Default | You can set |
|---|---|---|
| Marketing | 30 days | 12 hours to 30 days (needs Meta's Marketing Messages API) |
| Utility | 30 days | 30 seconds to 12 hours |
| Authentication | 10 minutes | 30 seconds to 15 minutes |

A message not delivered in time is dropped and not charged.

${CHECKED} Meta's guides: [Template overview](${META}/templates/overview), [Template management](${META}/templates/template-management)`),

  wa('template-rejected', 'Template approval, rejection, pause and appeal', 'How long review takes, the usual reasons Meta rejects a template, and what to do.', `${SETTINGS}`,
    'template verification, approval time, how long approval, rejected, rejection reason, invalid format, tag content mismatch, promotional, scam, abusive, paused, disabled, appeal, resubmit',
    `## How long approval takes
Usually minutes, and up to **24 hours**. Appeals are also decided within 24 hours.

## Why Meta rejects a template
1. A variable is missing a brace or isn't written like {{1}}.
2. Variables contain special characters such as #, $ or %.
3. Variables are not in order (for example {{1}} then {{3}}).
4. Too many variables for the length of the message.
5. The message starts or ends with a variable.
6. No sample was given, or the sample doesn't make sense.
7. The text is too long for its format.
8. The same body and footer already exist in another template.
9. It asks for sensitive numbers (full card, bank account or national ID) or documents that contain them.
10. It is abusive or threatening, for example threats of legal action or public shaming.
11. It breaks WhatsApp's Commerce or Business Messaging Policy, or looks like spam or a scam.
12. The category doesn't fit the wording.

## Reasons shown in ScalePods
| Code | What to change |
|---|---|
| INVALID_FORMAT | Variables, samples or layout |
| TAG_CONTENT_MISMATCH or INCORRECT_CATEGORY | Pick the right category, usually Marketing |
| PROMOTIONAL | Remove selling words, or use Marketing |
| ABUSIVE_CONTENT | Rewrite without the offending content |
| SCAM | Say clearly who you are and what you want |

## Fix it
1. Open ${TEMPLATES}, read the reason, and press **Edit**.
2. Change the wording or category and submit again. If it can't be edited here, make a new template with a new name.
3. If you believe Meta is wrong, appeal in WhatsApp Manager with sample values.

## Paused or disabled
People blocking, reporting or not reading a template lowers its rating. Meta pauses it for **3 hours**, then **6 hours**, and the third time disables it.
- A paused template can't be sent. A campaign using it pauses itself.
- Edit it to be more relevant, or write a new one, and send it to fewer, better-matched people.

${CHECKED} Meta's guides: [Template review](${META}/templates/template-review/), [Template pausing](${META}/templates/template-pausing)`),
];

/* ───────────────────────── Rules, limits, quality ───────────────────────── */

const RULES = [
  wa('rules', 'WhatsApp sending rules: first messages, the 24-hour window and STOP', 'Who to message, what you may send when, and what is not allowed.', SETTINGS,
    'sending rules, opt in, consent, permission, 24 hour window, customer service window, stop, unsubscribe, opt out, policy, prohibited, restricted industries, cold messaging, bought list',
    `## 1. Who to message first
Meta's policy asks that people **agree to hear from your business** before you message them. ScalePods doesn't ask you to prove it and doesn't block a campaign, so cold outreach can go out. The risk is yours to manage: if people block or report your messages, WhatsApp can lower your daily limit or restrict the number.

**Good practice**
- People who asked (enquiries, form fills, past customers) reply best.
- For cold lists, start small (20 to 50 a day), pick people the message fits, and say who you are and why you're writing.
- Avoid bought or scraped lists. They get reported quickly.
- Give an easy way out and watch the quality rating in ${CONNECTION}.

## 2. The 24-hour window
| Situation | What you can send |
|---|---|
| You are writing first | An approved template only |
| Within 24 hours of their last message | Any normal message or file |
| More than 24 hours after | An approved template only |

Each new message from them restarts the 24 hours.

## 3. Honour STOP
If someone writes **STOP**, **unsubscribe**, **opt out**, **cancel** or presses **Stop promotions**, ScalePods confirms once, blocks the number and stops their campaigns. Add an opt-out line or button to marketing templates.

## 4. Offer a real person
WhatsApp allows automated replies, but people must have a clear way to reach a human: take over in Conversations, or give a phone number, email or support link.

## 5. What is not allowed
Illegal goods and services, and restricted ones such as weapons, alcohol, tobacco, drugs, adult products, dating, multi-level marketing and payday loans. Gambling and other regulated trades have extra conditions. Political parties and campaigns are barred. Never ask for full card or ID numbers in a chat.

Read the full policy: [WhatsApp Business Messaging Policy](https://business.whatsapp.com/policy)

${CHECKED}`),

  wa('messaging-limits', 'Messaging limits: how many people you can message a day', 'The 250, 2,000, 10,000, 100,000 and unlimited levels, how to move up, and other limits.', SETTINGS,
    'messaging limit, daily limit, tier, 250, 1000, 2000, 10000, 100000, unlimited, increase limit, upgrade limit, per user limit, throughput, us numbers',
    `## What the limit counts
The number of **different people** you can message outside their 24-hour window in any rolling 24 hours. Replies inside the window don't count.

It belongs to your **business portfolio**: all your numbers share it.

## The levels
**250** (new) → **2,000** → **10,000** → **100,000** → **unlimited**

## From 250 to 2,000
Do one of these, and Meta then reviews your message quality:
- Verify your business, or
- Deliver 2,000 template messages to different people within 30 days, using high-quality templates.

## Above 2,000
Meta raises you one level automatically, within about 6 hours, when your messages are high quality **and** you used at least half your limit in the last 7 days.

A drop in quality rating no longer lowers your limit (since October 2025), but it does stop it from rising.

## Where to see it
**Daily limit** in ${CONNECTION}, or WhatsApp Manager, Account tools, Messaging limits. ScalePods campaigns don't send past it and carry on the next day. It can't see messages sent from other tools on the same portfolio.

## Other limits that can hold a message
- **Per-person marketing limit**: Meta caps how much marketing one person gets from all businesses together (error 131049). Wait at least 24 hours.
- **US numbers**: Meta does not currently deliver marketing templates to United States phone numbers. Utility and authentication are not covered by that rule.
- **Speed**: too many messages too fast (130429), or to the same person (131056). Wait and retry.

${CHECKED} Meta's guides: [Messaging limits](${META}/messaging-limits), [Per-user marketing limits](${META}/templates/marketing-templates/per-user-limits/)`),

  wa('quality-rating', 'Quality rating: keeping your number and templates healthy', 'What High, Medium and Low mean, what lowers them, and how to recover.', SETTINGS,
    'quality rating, quality, green, yellow, red, high medium low, blocked, reported, spam, recover rating, number health',
    `## Two ratings
- **Number rating**: in ${CONNECTION} as High, Medium, Low or Not rated yet.
- **Template rating**: in WhatsApp Manager, on each template.

Both come mainly from how people react: blocks, spam reports and, for templates, messages left unread.

| Rating | Meaning | What to do |
|---|---|---|
| High (green) | People are happy | Carry on |
| Medium (yellow) | Some blocks or reports | Send less, target better |
| Low (red) | Many blocks or reports | Stop cold sends and fix the cause |
| Not rated | New, or not enough messages yet | Start small |

With **Ease off when WhatsApp rates a number poorly** on (default), campaigns send half as much on Medium and wait on Low, then carry on by themselves.

## What lowers quality
- Messaging people who never agreed, or don't remember agreeing.
- Vague or pushy messages, or not saying who you are.
- Too many follow-ups to people who don't answer.
- No easy way to stop.

## How to recover
1. Pause the campaigns that caused it.
2. Send only to people who recently showed interest.
3. Rewrite the template: who you are, why them, one clear question, a Stop option.
4. Keep follow-ups to one or two, days apart.
5. Grow volume again slowly once the rating is High.

${CHECKED} Meta's guide: [Template quality](${META}/templates/template-quality/)`),

  wa('account-restricted', 'Account restricted, blocked or disabled by Meta', 'What Meta can do, how to see why and how to appeal.', SETTINGS,
    'account restricted, account banned, account disabled, blocked, policy violation, appeal, business support home, 131031, 368, account review rejected',
    `## What Meta can do
| Action | Effect |
|---|---|
| Warning | A notice naming the policy |
| 1 or 3 day block | No templates and no new numbers |
| 5, 7 or 30 day block | No messages at all and no new numbers |
| Account lock | No messages until an appeal succeeds |
| Permanent disablement | Removed from the WhatsApp Business Platform |

Serious abuse (such as scams) removes an account at once.

## Find out why
Open **Business Support Home** in Meta Business Suite and choose your WhatsApp account. Meta also emails the admins. ScalePods shows errors 131031 and 368 for a restricted account, and pauses affected campaigns.

## Appeal
1. In Business Support Home, choose the violation.
2. Press **Request Review**, explain what happened and what you changed, and submit.
3. A decision usually comes within 24 to 48 hours. Some spam restrictions can't be appealed and have to run out.

## Account review "Rejected" or "In review"
This is Meta's review of the WhatsApp account itself. In review needs nothing from you. If rejected, WhatsApp Manager shows the reason and the appeal.

## Before you send again
Fix the cause (usually consent, content or category). Don't open a new account to get round a restriction.

${CHECKED} Meta's guide: [Policy enforcement](${META}/policy-enforcement)`),
];

/* ───────────────────────── Campaigns, chats, AI ───────────────────────── */

const RUNNING = [
  wa('campaign-editor', 'How the campaign editor works', 'What each part of the editor does: who gets it, when it sends, messages, variables, preview and saving.', CAMPAIGNS,
    'editor, campaign editor, flow, canvas, variables, placeholders, follow up, preview, test, leads and data, save, create campaign, start',
    `## Open it
[Campaigns](${CAMPAIGNS}), then **New campaign**. To change a saved one press **Edit** (or **Pause and edit** while it runs).

## The two tabs
- **Flow**: the campaign from top to bottom. This is where you build it.
- **Leads & data**: upload a file, choose who gets it, and see what each person would receive.

## The flow, top to bottom
1. **First box, who gets it**: every lead with a WhatsApp number, one of your lists, or your upload.
2. **Second box, when it may send**: first and last day, hours, days, the wait between messages, a daily limit, the time zone, your sending number and **Stop when they reply**.
3. **Message boxes**: one approved template each. The wait between two messages is set on the line between them.
4. **+** adds another message. Up to 10.

On a wide screen a list of templates sits on the left: drag one into the flow.

## The panel on the right
Select a box and its settings show here (on a phone, below the flow). For a message there are two views:
- **Message**: choose the template, then what fills each {{ }}: a column from your data, fixed text, or a line the AI writes. Choose what happens when a person has nothing there.
- **Preview & test**: the message as a real lead gets it, and **Send test** to your own phone (a real message, which Meta charges for).

## Saving and starting
- **Create campaign** or **Save** keeps your work. Nothing is sent.
- A warning names what is still missing. Fix it, then save.
- **Start** is on the campaigns list, not in the editor.`),

  wa('create-campaign', 'Creating and starting a WhatsApp campaign', 'From New campaign to Start: messages, variables, leads, hours, limits and testing.', CAMPAIGNS,
    'create campaign, new campaign, sequence, steps, follow up, add leads, upload, csv, excel, google sheet, start, pause, schedule, sending hours, ab test, test message',
    `## Before you start
A connected number, at least one approved template and leads with WhatsApp numbers.

## Build it
1. Open [Campaigns](${CAMPAIGNS}) and press **New campaign**. Name it.
2. Add the first message: choose an approved template.
3. Choose what fills each variable: a lead column, the same text for all, or a line the AI writes. Say what happens if a lead has nothing there: skip them or use other text.
4. Add follow-ups (up to 10 messages): wait some days and hours, send on chosen days and hours, or on a date. A follow-up can go only to people who did or didn't read or click.
5. Optionally test a second version of a message against the first (A/B).
6. Under **Who gets it**, pick leads or **Upload your data**: Excel, CSV, TSV, ODS or JSON (up to 15 MB and 10,000 rows), a pasted list, or a Google Sheet link. A phone column is enough. Include country codes or choose the default country.
7. Under **When it may send**, set first and last day, hours and days (10:00 to 19:00, Monday to Friday, to begin with), the wait between messages, a sending limit, the time zone or each lead's local time, the number, and **Stop when they reply**.
8. In **Preview & test**, check real leads and **Send a test to your phone** (a real message, which Meta charges for).
9. Press **Save**, then **Start** on the campaign list.

## While it runs
- Messages go out on their own, inside your hours.
- A reply stops that person's follow-ups (unless you turned that off). STOP always stops them.
- **Pause** any time. To change it, use **Pause and edit**. Changed steps apply to people who haven't reached them.
- **See why** under Failed lists reasons and lets you retry those that can be retried.`),

  wa('better-campaigns', 'Running better WhatsApp campaigns', 'Practical ways to get more replies, fewer blocks and lower cost.', CAMPAIGNS,
    'optimize whatsapp, best practices, improve replies, better campaign, response rate, open rate, read rate, timing, personalisation, message copy, reduce cost, ab test',
    `## Audience
- Start with people who asked: recent enquiries, form fills, past customers who agreed.
- Small, well-matched groups beat one large blast. Start with 20 to 50 a day on a new number and grow while quality stays High.
- Remove numbers that aren't on WhatsApp and people who never engage.

## Message
- Say who you are in the first line.
- Say why you are writing to **them**: their enquiry, role or company.
- One idea and one easy question ("Would Tuesday work?").
- Short: two or three lines read best on a phone.
- Use quick reply buttons such as "Yes, tell me more" and "Not now".
- Always give a way to stop.
- Use an image or PDF only when it helps the person decide.

## Timing and follow-up
- Send in the lead's working hours, with each lead's local time if they are in several countries.
- Leave a few days between follow-ups, and stop after two.
- Use a random wait between messages rather than sending all at once.

## Replies
- Answer while the 24-hour window is open: replies are fastest then and you can type freely.
- Turn on alerts for interested replies in ${ALERTS}.
- Give the AI a clear company brief and FAQs so drafts are accurate.

## Measure in [Analytics](${ANALYTICS})
| If this is low | Try |
|---|---|
| Delivered | Check numbers and failure reasons |
| Read | Better audience and first line. Some people switch read receipts off |
| Replies | Simpler question, more relevant offer, different time |
| Positive replies | Narrower audience, clearer value |

Change one thing at a time and compare two versions with A/B before sending to everyone.

## Cost
Each delivered template is charged by Meta. Utility is only for real updates: don't use it to save money on sales messages.`),

  wa('conversations', 'Replying to chats: window, files, takeover, labels and notes', 'Why the reply box changes, sending files, pausing the AI and working as a team.', CHATS,
    'conversations, inbox, reply, chat, cannot send, cannot type, take over, pause ai, handoff, labels, notes, assign, saved replies, attach file, send photo, polish, write with ai',
    `## Reply
Open [Conversations](${CHATS}), pick a chat and type. **Write with AI** drafts a reply and **Polish** tidies yours (both use AI credits).

## Why you can't type
| What you see | Why | What to do |
|---|---|---|
| A template picker | More than 24 hours since their last message | Send an approved template |
| Nothing can be sent | They asked to stop | Don't message them |
| The AI is replying | The AI handles this chat | Take over first |

## Take over
Taking over pauses the AI and campaign messages for that person, for a number of days or until you turn them back on. Their messages still arrive.

## Files
Photos up to 5 MB, video and audio up to 16 MB, documents (PDF, Word, Excel, PowerPoint, text) up to 50 MB. Files only go inside the 24-hour window.

## Find a chat
Search by number, name, company, e-mail or a word in a message. Use the **All**, **Waiting** and **Interested** tabs, **Filters** (reply tag, campaign, 24-hour window, suggested reply, person, label, number) and the sort menu. **Clear** resets them. **Details** on an open chat shows the lead and campaigns.

## Team tools
Assign a chat, add labels, write notes only your team sees and save replies you send often.

## Replies not showing?
Check the number in ${CONNECTION}. If it says **Needs attention**, press **Repair**.`),

  wa('ai-replies', 'AI replies on WhatsApp: setup, approval and why it did not answer', 'Set up the AI, what it may say, when it sends by itself and why it stays quiet.', `${SETTINGS}`,
    'ai agent, ai reply, chatbot, auto reply, ai not replying, approval, draft, triggers, rules, knowledge base, faq, documents, office hours, test chat, credits',
    `## Set it up
1. In ${KNOWS}, write the company brief, add FAQ answers and documents (PDF, Word, txt, md or csv, up to 2 MB each, 10 documents).
2. In ${AI_REPLIES}, set the name, tone, language, instructions, booking link and topics to avoid.
3. Check the reply rules ("if they... then..."): reply, draft, hand to a person, or stop.
4. Press **Save**. The AI does nothing on WhatsApp until settings are saved.
5. Try it in **Test your AI**. Nothing is sent, but it uses AI credits.

## Approve or automatic
**Check replies before they're sent** is on by default: the AI writes a draft and you send it from Conversations. Turn it off to let it send by itself, within your office hours and the daily cap per person.

## Who gets an answer
A message no rule covers, a plain hello included, is answered too. Change **Messages no rule covers** to have the AI write it for you to check, or not reply.
While a message waits for your team, the person gets a short note saying so, at most once a day. Change the words under **While a message waits for your team**, or empty it to send nothing. It isn't sent while you check replies first, or outside office hours.

## Why the AI didn't answer
- AI settings were never saved.
- A draft is waiting for your approval.
- Someone took over that chat, or the AI handed it to a person (it then pauses for 7 days).
- The message was only "ok" or "thanks", or an automatic message.
- It was a photo, voice note or file with no words: a person answers those.
- No reply rule covers it and **Messages no rule covers** is set to not reply.
- Outside office hours: the reply waits as a draft.
- The person reached the daily cap of AI replies.
- The workspace has no AI credits left.
- The 24-hour window closed, or they opted out.

## Alerts
Choose which replies email you in ${ALERTS}. A handoff or a draft waiting always sends an alert.`),
];

/* ───────────────────────── Troubleshooting ───────────────────────── */

const FIXES = [
  wa('messages-failing', 'Why WhatsApp messages fail (error codes and fixes)', 'What each Meta error code means and what to do about it.', CAMPAIGNS,
    'message failed, not delivered, error code, 131026, 131047, 131048, 131049, 131050, 131056, 131042, 131031, 368, 132000, 132001, 132012, 132015, 132016, 133010, 130429, 131053, 131063, 131064, 130472, 190',
    `## Where to see the reason
Campaigns, **See why** under Failed. In Conversations, hover the red note under the message. [Analytics](${ANALYTICS}) counts the reasons.

## Person and delivery
| Code | Meaning | What to do |
|---|---|---|
| 131026 | Can't be delivered: not on WhatsApp, old app, or hasn't accepted WhatsApp's latest terms | Check the number; reach them another way. Campaigns skip it |
| 131047 | More than 24 hours since their last message | Send a template |
| 131049 | Meta held a marketing message (per-person limit) | Wait at least 24 hours. Retrying sooner fails again |
| 131050 | They opted out of your marketing messages | Don't send marketing to them |
| 130472 | Held as part of a Meta experiment | Nothing to fix |

## Speed
| Code | Meaning | What to do |
|---|---|---|
| 131056 | Too many messages to one person | Wait a while |
| 130429 | Sending too fast | Spread sends over more hours |

## Account, billing and number
| Code | Meaning | What to do |
|---|---|---|
| 131042 | Payment problem | Add or fix the payment method, then retry |
| 131048 | Sends limited after blocks or spam reports | Check quality and slow down |
| 131031, 368 | Account restricted | See Business Support Home |
| 131064 | Utility limit after wrong categories | Fix categories; wait for it to lift |
| 131063 | Marketing needs Meta's Marketing Messages API | Turn it on in WhatsApp Manager, then retry |
| 133010 | Number not registered | Reconnect the number |
| 190, 10, 131005 | Login expired or permission missing | Reconnect the number |

## Template
| Code | Meaning | What to do |
|---|---|---|
| 132000 | Wrong number of values | Give every variable a value in the step |
| 132001 | Template missing or not approved in that language | Check the Templates tab |
| 132012 | A value is in the wrong format | Match the template's format |
| 132015 | Template paused for low quality | Edit it, wait for approval |
| 132016 | Template disabled | Make a new one |
| 131053 | Media couldn't be uploaded | Use a supported file type and size |

## What ScalePods does by itself
Temporary failures are tried again up to 3 times. A problem that would fail everyone (account, billing, template) pauses the campaign and says why.

${CHECKED} Meta's guide: [Error codes](${META}/support/error-codes)`),

  wa('campaign-not-sending', 'WhatsApp campaign not starting or not sending', 'Check these in order when Start fails or an active campaign stays quiet.', CAMPAIGNS,
    'campaign not sending, campaign stuck, pending, waiting, cannot start, start button, paused by itself, nothing sent',
    `## It won't start
The message on screen names the reason:
- **A template isn't approved**, or isn't on the chosen number.
- **No steps or no leads** with a WhatsApp number.
- **A variable has no value** for some leads.
- **The number isn't live**: fix it in ${CONNECTION}.

## It is Active but nothing goes out
1. Is it inside the **sending days and hours**, in the campaign's (or the lead's) time zone?
2. Is the **first day** still ahead, or the **last day** passed?
3. Is the next step **not due yet** (its wait, days or date)?
4. Is it waiting the **time between messages**, or has it reached its own **sending limit**?
5. Has your **Meta daily limit** been reached? It continues the next day.
6. Is the number's **quality Low** (campaigns wait) or Medium (half speed)?
7. Did someone **take over** that person's chat?
8. Does the number **need attention**?

## It paused by itself
The card says why, usually billing, an account restriction, a paused template or a lost number. Fix it, then press **Resume**.

## Some leads show Failed
Press **See why**. Common: not on WhatsApp, no value for a variable, opted out, per-person marketing limit. "Sending was interrupted" means check the chat before sending again.

Messages are sent once a minute, so give a newly started campaign a few minutes.`),

  wa('connection-problems', 'Problems connecting a number or receiving replies', 'Meta window errors, registration and webhook warnings, and Needs attention.', SETTINGS,
    'cannot connect, connect failed, popup blocked, meta window, number already used, registration failed, webhook, replies not arriving, needs attention, repair, token expired, reconnect',
    `## Meta's window doesn't open
Allow pop-ups for ScalePods, turn off blockers for facebook.com, wait a moment after the page loads and press again.

## Errors while connecting
| You see | Do this |
|---|---|
| "Meta didn't share which number you picked" | Connect again and finish every screen in the window |
| "Meta couldn't find that phone number with this login" | Sign in as an admin of the business that owns the number |
| "Already connected to another workspace" | Disconnect it there first |
| "Already used by another ScalePods tool" | Use a different number |
| A warning starting "Register:" | Often a two-step PIN already set. Turn two-step verification off in WhatsApp Manager and connect again |
| "Setup was interrupted" | Connect again |
| "WhatsApp isn't set up on the server yet" | Contact ScalePods support |

## Number shows Needs attention
- Replies no longer come to ScalePods: press **Repair**. If another tool uses the number, it stops getting the replies.
- The saved login can't be read or has expired: **Disconnect**, then connect again.

## Status looks out of date
Press **Check now**. ScalePods also checks every hour.

## Still stuck?
Open a ticket in [Help & support](/dashboard/support) with the number, the time and the exact message you saw. Don't send passwords or codes.`),

  wa('faq', 'WhatsApp questions people ask most', 'Short answers about numbers, templates, limits, cost and rules.', HOME,
    'faq, common questions, personal number, same number, send to anyone, bulk, groups, broadcast, green tick, cost, how long',
    `## Can I use my personal or current WhatsApp number?
Only after deleting it from the WhatsApp app. A separate business number is better.

## Can I use the number in the app and in ScalePods at the same time?
Not with ScalePods today. Once connected, chat from ScalePods.

## Can I message anyone?
ScalePods doesn't block cold messages, but Meta's policy asks that people agree to hear from you, and first contact needs an approved template. Blocks and reports can get a number restricted, so start small and write to people the message fits.

## Why do I need a template?
Meta requires one for any message outside the 24-hour window.

## How long does approval take?
Usually minutes, up to 24 hours.

## How many people can I message a day?
250 to begin with, across your whole business, rising to 2,000, 10,000, 100,000 and unlimited.

## Why did one person not get my marketing message?
Often Meta's per-person marketing limit (131049) or a number that isn't on WhatsApp (131026).

## Can I send marketing to US numbers?
Meta does not currently deliver marketing templates to US numbers.

## Can ScalePods message WhatsApp groups?
No. It sends to individuals.

## What does it cost?
Meta charges per delivered message, by country and category. See [costs and payment](/help/whatsapp-billing).

## Is business verification required?
Not to start. It raises your limits.

## Where do I get help?
Ask ScalePods AI, or open a ticket in [Help & support](/dashboard/support).`),
];

export const WHATSAPP_HELP_COLLECTIONS: { id: string; title: string; description: string; articles: HelpKbArticle[] }[] = [
  { id: 'whatsapp-setup', title: 'WhatsApp: set up', description: 'Meta accounts, business verification, connecting and verifying your number, and Meta’s charges.', articles: SETUP },
  { id: 'whatsapp-templates', title: 'WhatsApp: templates', description: 'Creating templates, Marketing or Utility, rules, approval and rejection.', articles: TEMPLATE_GUIDES },
  { id: 'whatsapp-rules', title: 'WhatsApp: rules, limits and quality', description: 'Opt-in, the 24-hour window, daily limits, quality rating and restrictions.', articles: RULES },
  { id: 'whatsapp-campaigns', title: 'WhatsApp: campaigns, chats and AI', description: 'Running campaigns, getting better results, replying and AI replies.', articles: RUNNING },
  { id: 'whatsapp-fixes', title: 'WhatsApp: troubleshooting', description: 'Failed messages, quiet campaigns, connection problems and common questions.', articles: FIXES },
];

export const WHATSAPP_HELP_ARTICLES: HelpKbArticle[] = WHATSAPP_HELP_COLLECTIONS.flatMap((c) => c.articles);

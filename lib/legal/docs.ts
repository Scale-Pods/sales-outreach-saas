import { COMPANY } from "./company";
import licences from "./licences.json";
import { PLANS, inr } from "@/lib/saas/plans";

/** A paragraph, a bullet list or a table. Text may contain [label](href) links. */
export type Block = string | { list: string[] } | { table: { head: string[]; rows: string[][] } };
export type Section = { title: string; blocks: Block[] };
export type LegalDoc = { slug: string; path: string; title: string; summary: string; sections: Section[] };

const { legalName: LLP, product: P, email: EMAIL, address: ADDRESS } = COMPANY;
const MAIL = `[${EMAIL}](mailto:${EMAIL})`;

const contact = (about: string): Section => ({
    title: "Contact",
    blocks: [`Questions about ${about}: ${MAIL}, or write to ${LLP}, ${ADDRESS}.`],
});

const SUBPROCESSORS = [
    ["Supabase", "Database, sign-in and file storage (including call recordings)", "All customer data"],
    ["Vercel", "Hosting the application", "Requests, server logs"],
    ["Vapi", "Running AI voice calls", "Phone numbers, agent instructions, call audio and transcripts"],
    ["Twilio", "Phone numbers and carrying calls", "Phone numbers, call details"],
    ["Maqsam", "Carrying calls on numbers connected through it", "Phone numbers, call audio"],
    ["Dialnexa", "Running AI voice calls and phone numbers in India", "Phone numbers, agent instructions, call audio and transcripts"],
    ["ElevenLabs, Deepgram, Cartesia, Microsoft Azure", "Speech synthesis and transcription, depending on the voice chosen", "Call audio and text"],
    ["Anthropic, OpenAI, Google Gemini, OpenRouter", "AI drafting, reply triage and call analysis", "The message or transcript being processed"],
    ["Google", "Sign in with Google and connected Gmail inboxes", "Name, email address; mail in inboxes you connect"],
    ["Razorpay", "Payments and subscriptions", "Billing details and payment data"],
    ["Amazon Web Services (SES)", "Sending the platform's own emails (confirmations, alerts, support)", "Recipient address and message"],
    ["Reoon", "Checking that lead email addresses exist", "Lead email addresses"],
    ["Hunter, Apollo, People Data Labs", "Lead discovery and enrichment, only when you use it", "Search criteria, names, company domains"],
];

const SECURITY_MEASURES = [
    "Encryption in transit with TLS, and HTTP security headers on every page.",
    "Connected mailbox credentials and OAuth tokens are encrypted with AES-256-GCM before storage. Voice provider keys are kept encrypted in Supabase Vault.",
    "Each workspace's data is separated with database row-level security and workspace checks on the server.",
    "Passwords are stored only as salted hashes. New email accounts must confirm their address. Two-factor authentication (TOTP) can be turned on from the email workspace's account security settings.",
    "Session cookies are HttpOnly and, in production, Secure. The main session expires after 8 hours, or after 30 days if you choose “Keep me signed in” on the sign-in page.",
    "Rate limits on sign-in, password reset and public forms.",
    "Audit logs for security-relevant actions.",
    "Outbound webhooks are blocked from reaching private network addresses, and incoming email HTML is sanitised before it is shown.",
];

export const LEGAL_DOCS: LegalDoc[] = [
    {
        slug: "privacy",
        path: "/privacy",
        title: "Privacy Policy",
        summary: "What we collect, why, who receives it and what you can do about it.",
        sections: [
            {
                title: "Who this covers",
                blocks: [
                    `${P} is operated by ${LLP}, ${ADDRESS}.`,
                    "For your own account, billing and support data, we decide why and how it is used (we are the controller, or data fiduciary). For the leads, messages and calls our customers load into their workspace, the customer decides and we process on their instructions (we are the processor). If a business that uses ScalePods contacted you, ask that business first; you can also use the [Privacy Center](/privacy-center).",
                ],
            },
            {
                title: "What we collect",
                blocks: [
                    {
                        list: [
                            "Account: name, work email address, company name, password (stored only as a hash) and your consent choices. With Google sign-in we receive your name, email address and profile picture.",
                            "Workspace content: leads and their contact details, campaigns, emails sent and received, call recordings, transcripts and outcomes, knowledge-base files, and the settings and API keys you connect.",
                            "Billing: plan, invoices, billing name, address and GSTIN. Card, UPI and bank details are entered with Razorpay and do not reach our systems.",
                            "Technical: IP address, browser type, timestamps and error and audit logs. Email open and click tracking stores a hash of the IP address, not the address itself.",
                        ],
                    },
                ],
            },
            {
                title: "Why we use it",
                blocks: [
                    "To run the service you signed up for, keep it secure, bill you, answer support requests and meet legal duties. We send product news and offers only if you opted in. The lawful basis for each purpose is set out in [Legal Basis](/legal/legal-basis).",
                    "We do not sell personal data, show advertising or use your content to train AI models of our own.",
                ],
            },
            {
                title: "Google user data",
                blocks: [
                    "If you connect a Gmail inbox, we access it only to send your campaigns, read replies and show them in your Unibox, and to run the features you turn on for that mail. You can disconnect it in your workspace or in your Google account at any time.",
                    "ScalePods' use and transfer of information received from Google APIs to any other app will adhere to the [Google API Services User Data Policy](https://developers.google.com/terms/api-services-user-data-policy), including the Limited Use requirements.",
                ],
            },
            {
                title: "AI processing",
                blocks: [
                    "Features such as reply drafts, triage and call analysis send the relevant message or transcript to the AI provider that performs the task. AI output can be wrong; review it before relying on it.",
                ],
            },
            {
                title: "Sharing and transfers",
                blocks: [
                    "We share data with the service providers listed under [Third-Party Disclosure](/legal/third-party-disclosure), with teammates in your workspace according to their role, with authorities when the law requires it, and with a successor if the business is merged or sold.",
                    "Some providers process data outside your country, including in the United States. Where the law requires a transfer safeguard, such as Standard Contractual Clauses, it applies to that transfer.",
                ],
            },
            {
                title: "How long we keep it",
                blocks: ["See [Data Retention](/legal/data-retention)."],
            },
            {
                title: "Your rights",
                blocks: [
                    "You can ask to access, correct, export or delete your personal data, to restrict or object to processing, to withdraw consent, and to nominate someone to act for you where the law provides it. Use the [Privacy Center](/privacy-center) or email us. See [GDPR Compliance](/legal/gdpr) and [Data Deletion](/legal/data-deletion).",
                ],
            },
            {
                title: "Children",
                blocks: [`${P} is a business product for people aged 18 and over. We do not knowingly collect children's data.`],
            },
            {
                title: "Complaints and grievances",
                blocks: [
                    `Write to our Grievance Officer at ${MAIL}. We acknowledge complaints within 48 hours and aim to resolve them within 30 days. You may also complain to your data protection authority, or in India to the Data Protection Board once its complaint process applies to you.`,
                ],
            },
            contact("this policy"),
        ],
    },
    {
        slug: "terms",
        path: "/terms",
        title: "Terms & Conditions",
        summary: "The agreement for using the service.",
        sections: [
            {
                title: "Agreement",
                blocks: [
                    `These terms are between you and ${LLP}. By creating an account or using ${P} you accept them, together with the [Privacy Policy](/privacy), [Payments & Subscriptions](/legal/payments), the [Refund Policy](/refund-policy) and, for personal data we process for you, the [Data Processing Agreement](/legal/dpa). If you act for an organisation, you confirm you may bind it. You must be at least 18.`,
                ],
            },
            {
                title: "Accounts",
                blocks: [
                    "Use your work email address. Personal and disposable email addresses cannot create accounts, and the number of accounts per company domain depends on its plan.",
                    "Keep your credentials secure. You are responsible for activity under your account and for the people you invite. Tell us promptly about any unauthorised access.",
                ],
            },
            {
                title: "Acceptable use",
                blocks: [
                    "You must not:",
                    {
                        list: [
                            "send spam, or email or call people without a lawful basis;",
                            "ignore unsubscribe, opt-out or do-not-call requests;",
                            "call numbers registered on a do-not-disturb or do-not-call list where that is prohibited, or call outside permitted hours;",
                            "record calls without giving any notice and getting any consent the law requires;",
                            "present an AI caller as a human where disclosure is required or when the person asks;",
                            "harass, deceive or impersonate anyone, or promote anything illegal;",
                            "upload malware, probe or disrupt the service, get around plan or account limits, or resell the service without our written agreement.",
                        ],
                    },
                ],
            },
            {
                title: "Your responsibilities for outreach",
                blocks: [
                    "You choose who to contact and what to say. You are responsible for the lists you import, your legal basis and consent, required identification and opt-out wording, and compliance with the email, telemarketing, call-recording and data protection laws that apply to you and to the people you contact, including TRAI rules in India, GDPR and ePrivacy rules in Europe and the CAN-SPAM Act and TCPA in the United States.",
                    "Accounts you connect (for example Vapi, Twilio or your mailboxes) are also governed by that provider's terms, and their charges are yours.",
                ],
            },
            {
                title: "Your content and our service",
                blocks: ["You keep ownership of your content. See [Intellectual Property](/legal/intellectual-property)."],
            },
            {
                title: "Availability and AI output",
                blocks: [
                    "We work to keep the service available but do not promise it will be uninterrupted or error-free, unless a written service level agreement says otherwise. Maintenance and third-party outages can interrupt it.",
                    "AI-generated drafts, scores, transcripts and summaries may be inaccurate. We do not promise any particular sales result or email deliverability.",
                ],
            },
            {
                title: "Suspension and termination",
                blocks: [
                    "You can stop using the service and ask us to close your account at any time. We may suspend or end access for a material breach, unpaid fees, abuse or a legal or security risk, with notice where practical. On termination your right to use the service ends; data is handled as described in [Data Retention](/legal/data-retention). Export anything you need before closing.",
                ],
            },
            {
                title: "Liability and indemnity",
                blocks: [
                    "To the extent the law allows, the service is provided as is, and we are not liable for indirect or consequential loss, or for lost profit, revenue, goodwill or data. Our total liability for all claims is limited to what you paid us in the 12 months before the claim.",
                    "You will indemnify us against claims, fines and costs arising from your content, your outreach or your breach of these terms.",
                    "Nothing here limits liability that cannot be limited by law.",
                ],
            },
            {
                title: "Governing law and changes",
                blocks: [
                    "These terms are governed by the laws of India, and the courts at Mumbai have jurisdiction, without removing mandatory protections you have where you live.",
                    "We may update these terms. For material changes we will notify account holders by email or in the product before they take effect.",
                ],
            },
            contact("these terms"),
        ],
    },
    {
        slug: "gdpr",
        path: "/legal/gdpr",
        title: "GDPR Compliance",
        summary: "Roles, rights and how requests are handled under GDPR and UK GDPR.",
        sections: [
            {
                title: "Our roles",
                blocks: [
                    "Controller: for account, billing, support and website data. Processor: for leads, messages and call data our customers put into their workspaces. Customers using the service for people in the EU or UK are controllers of that data and are covered by our [Data Processing Agreement](/legal/dpa).",
                ],
            },
            {
                title: "Rights you can exercise",
                blocks: [
                    {
                        table: {
                            head: ["Right", "What it means", "How"],
                            rows: [
                                ["Access", "A copy of your personal data", "Privacy Center or email"],
                                ["Rectification", "Correct wrong data", "Account settings or email"],
                                ["Erasure", "Delete your data, subject to legal exceptions", "Privacy Center or email"],
                                ["Restriction and objection", "Limit or stop certain processing", "Email"],
                                ["Opt out of outreach", "Stop being contacted", "Unsubscribe link or Privacy Center"],
                                ["Portability", "Your data in a common format", "Email"],
                                ["Withdraw consent", "Change a choice you made", "Settings, Manage cookies or email"],
                                ["Automated decisions", "Ask for human review of a decision made only by software", "Email"],
                            ],
                        },
                    },
                    "We verify identity before releasing or deleting data and reply within one month. Complex requests can take up to two more months; we will tell you if so. Requests are free unless clearly unfounded or excessive. Where we are only the processor, we pass the request to the customer and help them answer it.",
                ],
            },
            {
                title: "Commitments",
                blocks: [
                    {
                        list: [
                            "Process only for stated purposes, and collect what those need.",
                            "Protect data as described in [Data Security](/security).",
                            "Tell customers about personal data breaches as set out in the [Data Breach Procedure](/legal/breach-procedure).",
                            "List our service providers in [Third-Party Disclosure](/legal/third-party-disclosure).",
                            "Use transfer safeguards where data leaves the EEA or UK and the law requires them.",
                        ],
                    },
                    "You may complain to the supervisory authority where you live or work.",
                ],
            },
            contact("GDPR"),
        ],
    },
    {
        slug: "cookies",
        path: "/legal/cookies",
        title: "Cookie Consent",
        summary: "Every cookie and browser storage item we use, and your choices.",
        sections: [
            {
                title: "Where things stand",
                blocks: [
                    "Some cookies are needed for the service to work. Our own analytics cookies are optional. After you answer the cookie banner we count page visits and clicks; unless Analytics is on, this is not linked to you and sets no cookie. The Analytics switch under “Manage cookies” is on when you first open it. We do not use advertising or cross-site tracking cookies, and no outside analytics company receives this data.",
                ],
            },
            {
                title: "Necessary cookies",
                blocks: [
                    {
                        table: {
                            head: ["Name", "Purpose", "Lasts"],
                            rows: [
                                ["auth_token", "Keeps you signed in", "8 hours, or 30 days if you choose “Keep me signed in”"],
                                ["sb-…-auth-token (one or more)", "Sign-in session for the email workspace and Google sign-in", "Until sign-out or expiry"],
                                ["__Host-sp_workspace_id", "Remembers the workspace you are in", "30 days"],
                                ["sp_email_session_tried", "Prevents a sign-in redirect loop", "Up to 1 minute"],
                                ["sp_consent", "Stores your cookie choice. When you are signed in, the same choice is also saved to your account so we do not ask again on another browser", "1 year"],
                            ],
                        },
                    },
                ],
            },
            {
                title: "Analytics",
                blocks: [
                    {
                        table: {
                            head: ["Name", "Purpose", "Lasts"],
                            rows: [
                                ["sp_vid", "A random number that tells one browser from another", "6 months"],
                                ["sp_sid", "A random number that groups the pages of one visit", "30 minutes after your last action"],
                            ],
                        },
                    },
                    "Once you have answered the banner we record the pages opened, the position of clicks and the name of the button or link clicked, how far a page is scrolled, how long it is visible, the screen size and the site you came from. With “Accept necessary” none of this is tied to a cookie, a browser or an account. With Analytics on, the two cookies above link your visits together and, when you are signed in, to your account. We do not record what you type, take screen recordings or store your IP address with this data. It is deleted after 180 days, and only our own team can see it.",
                ],
            },
            {
                title: "On-device preferences",
                blocks: [
                    "Browser storage keeps your light or dark theme, panel sizes and positions, starred conversations and unsent drafts. It stays on your device and can be cleared in your browser.",
                ],
            },
            {
                title: "Third parties",
                blocks: [
                    "The Razorpay checkout and Google sign-in screens set their own cookies when you use them. Fonts are loaded from Google Fonts, which receives your IP address with that request.",
                ],
            },
            {
                title: "Changing your choice",
                blocks: [
                    "Use “Manage cookies” in the footer of any public page, or the cookie button beside your name inside the app. Choosing “Accept necessary” removes the analytics cookies and stops linking activity to you. You can also block or delete cookies in your browser; if you block necessary cookies you will not be able to sign in.",
                ],
            },
            contact("cookies"),
        ],
    },
    {
        slug: "legal-basis",
        path: "/legal/legal-basis",
        title: "Legal Basis",
        summary: "The lawful ground for each kind of processing.",
        sections: [
            {
                title: "Processing we decide on",
                blocks: [
                    {
                        table: {
                            head: ["Purpose", "Data", "Basis (GDPR Art. 6)"],
                            rows: [
                                ["Create and run your account", "Account data", "Contract"],
                                ["Take payment, issue invoices", "Billing data", "Contract and legal obligation"],
                                ["Keep tax and accounting records", "Invoices", "Legal obligation"],
                                ["Secure the service, prevent abuse, enforce account limits", "Logs, IP address, email domain", "Legitimate interests"],
                                ["Support requests", "Messages and account data", "Contract and legitimate interests"],
                                ["Service notices (security, billing, changes)", "Email address", "Contract"],
                                ["Product news and offers", "Email address", "Consent"],
                                ["Optional analytics cookies", "Page visits and clicks linked to a browser or account", "Consent"],
                                ["Count visits without identifying anyone", "Page visits and clicks", "Legitimate interests"],
                                ["Respond to authorities and defend claims", "Relevant records", "Legal obligation and legitimate interests"],
                            ],
                        },
                    },
                    "Under India's Digital Personal Data Protection Act, 2023, we rely on your consent or on the legitimate uses the Act permits.",
                ],
            },
            {
                title: "Outreach our customers run",
                blocks: [
                    "The customer is the controller and must have a lawful basis for every person they email or call, for example consent, or legitimate interests for relevant business-to-business contact where local law allows it. We do not choose that basis for them. Opt-outs must always be honoured.",
                ],
            },
            contact("legal basis"),
        ],
    },
    {
        slug: "marketing-consent",
        path: "/legal/marketing-consent",
        title: "Marketing Consent",
        summary: "When we may send you marketing, and the rules for outreach sent through ScalePods.",
        sections: [
            {
                title: "Marketing from us",
                blocks: [
                    "We send product news and offers only if you tick the optional box when you sign up or turn it on later. It is never pre-ticked and is not a condition of using the service. We record your choice and when you made it.",
                    "Change it any time under Settings in your workspace, with the link in any marketing email, or by emailing us. Withdrawing is as easy as giving consent and does not affect service messages such as password resets, billing or security notices.",
                ],
            },
            {
                title: "Outreach sent by our customers",
                blocks: [
                    "Customers who email or call through ScalePods must:",
                    {
                        list: [
                            "have consent or another lawful basis before contacting someone;",
                            "say who they are and why they are contacting;",
                            "offer a clear way to opt out and honour it without delay;",
                            "follow do-not-call and do-not-disturb lists, calling-hour rules and call-recording notices;",
                            "keep evidence of consent where the law requires it.",
                        ],
                    },
                    "If someone sent you a message through ScalePods, use its unsubscribe link or the [Privacy Center](/privacy-center). Email opt-outs made there stop active sequences and add the address to the sender's suppression list. To stop phone calls, tell the caller or email us with your number.",
                ],
            },
            contact("marketing consent or unwanted messages"),
        ],
    },
    {
        slug: "data-deletion",
        path: "/legal/data-deletion",
        title: "Data Deletion",
        summary: "How to have your data deleted and what happens next.",
        sections: [
            {
                title: "How to ask",
                blocks: [
                    {
                        list: [
                            "Account holders: email us from the address on your account and say whether you want one account or the whole workspace deleted.",
                            "People contacted through ScalePods: use the [Privacy Center](/privacy-center) and choose Data deletion. For phone numbers, email us.",
                        ],
                    },
                ],
            },
            {
                title: "What happens",
                blocks: [
                    {
                        list: [
                            "An email opt-out or deletion request made in the Privacy Center stops active email sequences to that address straight away.",
                            "We verify that the request comes from the person it concerns.",
                            "We delete the data from active systems within 30 days of verification and confirm to you. Where a customer is the controller, we act on their instruction or pass your request to them.",
                            "Backups are overwritten in their normal cycle.",
                        ],
                    },
                ],
            },
            {
                title: "What may be kept",
                blocks: [
                    "Invoices and tax records for as long as the law requires, records needed to deal with fraud, abuse or a legal claim, and a suppression entry with the email address so that it is not contacted again.",
                ],
            },
            {
                title: "Google data",
                blocks: [
                    "Disconnecting a Google inbox stops further access. You can also remove ScalePods in your Google Account under third-party access. Ask us to delete what was already synced.",
                ],
            },
            contact("deletion"),
        ],
    },
    {
        slug: "data-retention",
        path: "/legal/data-retention",
        title: "Data Retention",
        summary: "How long each kind of data is kept.",
        sections: [
            {
                title: "Retention periods",
                blocks: [
                    {
                        table: {
                            head: ["Data", "Kept for"],
                            rows: [
                                ["Account and workspace settings", "Until the account or workspace is deleted"],
                                ["Campaigns, call logs, recordings, transcripts, knowledge base", "Until you delete them or the workspace is deleted"],
                                ["Leads and Lead Discovery results, on a paid plan", "Until you delete them or the workspace is deleted"],
                                ["Leads not in a campaign or list, and saved Lead Discovery results, on Free", "14 days"],
                                ["The same, after a paid plan ends", "14 days (Basic), 21 days (Growth) or 30 days (Enterprise) after it ends"],
                                ["Synced inbox message records", "90 days"],
                                ["AI assistant chats and uploaded files", "30 days"],
                                ["Webhook delivery logs, finished email verification jobs", "30 days"],
                                ["AI agent run logs and deliverability reviews", "60 days"],
                                ["Email confirmation links / password reset links", "24 hours / 30 minutes"],
                                ["Team invitations", "7 days"],
                                ["Invoices and tax records", "As required by law (generally 8 years in India)"],
                                ["Suppression (do-not-contact) entries", "While needed to honour the opt-out"],
                            ],
                        },
                    },
                    "Timed deletions run automatically in batches, so removal can lag slightly behind the period shown.",
                ],
            },
            {
                title: "Closing your workspace",
                blocks: [
                    "Export what you need first. Ask us to delete the workspace and we remove it within 30 days of verifying the request, except for the records listed under [Data Deletion](/legal/data-deletion). Cancelling a paid plan moves the workspace to the free tier. Your data is not deleted at once: leads that are not in a campaign or list, and saved Lead Discovery results, are kept for the period above, counted from the day the plan ends, and you are emailed before leads are removed. Subscribing again keeps everything.",
                    "Copies held by providers you connect with your own accounts, such as Vapi, Twilio or your mailbox, follow your settings with them.",
                ],
            },
            contact("retention"),
        ],
    },
    {
        slug: "dpa",
        path: "/legal/dpa",
        title: "Data Processing Agreement",
        summary: "Terms that apply when we process personal data on a customer's behalf.",
        sections: [
            {
                title: "Scope",
                blocks: [
                    `This agreement forms part of the [Terms](/terms) between the customer (controller) and ${LLP} (processor) whenever we process personal data for the customer. If it conflicts with the Terms on data protection, this agreement prevails. For a signed copy, email ${MAIL}.`,
                ],
            },
            {
                title: "Processing details",
                blocks: [
                    {
                        table: {
                            head: ["Item", "Detail"],
                            rows: [
                                ["Subject and duration", "Providing the service, for as long as the customer uses it, plus the deletion period"],
                                ["Nature and purpose", "Storing leads, sending email, placing and analysing calls, reporting, AI assistance"],
                                ["Types of data", "Names, business and personal contact details, messages, call audio and transcripts, outcomes, custom fields"],
                                ["People concerned", "The customer's leads, prospects, customers and users"],
                                ["Special category data", "Not intended; the customer must not upload it without a written agreement"],
                            ],
                        },
                    },
                ],
            },
            {
                title: "Our obligations",
                blocks: [
                    {
                        list: [
                            "Process only on the customer's documented instructions, which include these terms and the settings chosen in the product, unless the law requires otherwise.",
                            "Make sure people with access are bound by confidentiality.",
                            "Apply the security measures below.",
                            "Help the customer answer requests from individuals, and with security, breach notification and impact assessments, taking into account what we do.",
                            "Notify the customer of a personal data breach without undue delay, and no later than 72 hours after becoming aware of it.",
                            "At the end of the service, delete or return the data as the customer chooses, unless law requires us to keep it.",
                            "Provide information reasonably needed to show compliance, and allow an audit on reasonable notice, no more than once a year unless a breach or authority requires it.",
                        ],
                    },
                ],
            },
            {
                title: "Sub-processors",
                blocks: [
                    "The customer gives general authorisation to use the providers listed in [Third-Party Disclosure](/legal/third-party-disclosure). We bind them to data protection obligations and remain responsible for their performance. We will update that list before adding a new one; a customer who objects on reasonable data protection grounds may end the affected service.",
                ],
            },
            {
                title: "Customer obligations",
                blocks: ["The customer confirms it has a lawful basis and has given required notices for the data it loads and the outreach it runs, and that its instructions are lawful."],
            },
            { title: "International transfers", blocks: ["Where data protected by GDPR or UK GDPR is transferred to a country without an adequacy decision, the applicable Standard Contractual Clauses (and UK Addendum) are incorporated by reference."] },
            { title: "Security measures", blocks: [{ list: SECURITY_MEASURES }] },
            contact("data processing"),
        ],
    },
    {
        slug: "third-party-disclosure",
        path: "/legal/third-party-disclosure",
        title: "Third-Party Disclosure",
        summary: "The service providers that can receive data, and why.",
        sections: [
            {
                title: "Service providers",
                blocks: [
                    { table: { head: ["Provider", "Used for", "Data"], rows: SUBPROCESSORS } },
                    "A provider receives data only when a feature that needs it is in use. Where you connect your own account (for example Vapi, Twilio or an AI key), that provider also processes data under your agreement with it.",
                ],
            },
            {
                title: "Other disclosures",
                blocks: [
                    {
                        list: [
                            "Integrations and webhooks you set up send data where you point them.",
                            "Authorities, courts or regulators, when legally required.",
                            "Professional advisers bound by confidentiality.",
                            "A buyer or successor in a merger or sale, under the same protections.",
                        ],
                    },
                    "We do not sell or rent personal data.",
                ],
            },
            contact("our providers"),
        ],
    },
    {
        slug: "security",
        path: "/security",
        title: "Data Security",
        summary: "The measures that protect your data.",
        sections: [
            { title: "Technical measures", blocks: [{ list: SECURITY_MEASURES }] },
            {
                title: "Your part",
                blocks: [{ list: ["Use a strong, unique password and turn on two-factor authentication.", "Give teammates only the access they need and remove people who leave.", "Rotate any API key you think has been exposed."] }],
            },
            {
                title: "Certifications",
                blocks: ["We do not currently claim a third-party security certification such as SOC 2 or ISO 27001. Some of our infrastructure providers hold their own."],
            },
            {
                title: "Report a vulnerability",
                blocks: [`Email ${MAIL} with the steps to reproduce it. Please do not access other people's data or disrupt the service, and give us reasonable time to fix it before publishing.`],
            },
        ],
    },
    {
        slug: "breach-procedure",
        path: "/legal/breach-procedure",
        title: "Data Breach Procedure",
        summary: "What we do if personal data is exposed, and by when.",
        sections: [
            {
                title: "Steps",
                blocks: [
                    {
                        table: {
                            head: ["Step", "What happens", "Timing"],
                            rows: [
                                ["1. Report", "Anyone who suspects a breach reports it to us", "Immediately"],
                                ["2. Contain", "Revoke keys and sessions, block access, isolate affected systems", "As soon as detected"],
                                ["3. Assess", "What data, whose, how much, and the likely harm", "Within 24 hours"],
                                ["4. Notify", "Regulators, customers and individuals as below", "Within the legal deadlines"],
                                ["5. Fix and record", "Remove the cause, log the incident and decisions", "After containment"],
                            ],
                        },
                    },
                ],
            },
            {
                title: "Notification deadlines",
                blocks: [
                    {
                        list: [
                            "Customers whose data we process: without undue delay and within 72 hours of becoming aware.",
                            "EU or UK supervisory authority, where we are controller and there is a risk to people: within 72 hours.",
                            "CERT-In, for reportable cyber incidents in India: within 6 hours of noticing.",
                            "Data Protection Board of India and affected individuals: as the Digital Personal Data Protection Act and its rules require.",
                            "Affected individuals under GDPR, where the risk to them is high: without undue delay.",
                        ],
                    },
                    "A notice says what happened, what data was involved, the likely consequences, what we have done, what you can do and whom to contact. Details not yet known follow as they are confirmed.",
                ],
            },
            { title: "Report an incident", blocks: [`Email ${MAIL} with “Security incident” in the subject.`] },
        ],
    },
    {
        slug: "intellectual-property",
        path: "/legal/intellectual-property",
        title: "Intellectual Property",
        summary: "Who owns the platform, your content and the output.",
        sections: [
            {
                title: "Ours",
                blocks: [
                    `${LLP} and its licensors own the platform, software, design, documentation, templates and the ScalePods name and marks. You get a limited, non-exclusive, non-transferable right to use the service for your business while your account is active. Do not copy, resell, reverse engineer (except where the law allows) or use our marks without written permission.`,
                ],
            },
            {
                title: "Yours",
                blocks: [
                    "You keep all rights in your leads, messages, scripts, recordings and files. You give us permission to host and process them only to provide, secure and support the service. You confirm you have the right to upload them.",
                    "As between you and us, drafts, summaries and other output made for you are yours to use. AI output may resemble output given to others and may not be protected by copyright.",
                ],
            },
            { title: "Feedback", blocks: ["We may use suggestions you send us without obligation."] },
            {
                title: "Infringement notices",
                blocks: [
                    `Email ${MAIL} with the work you own, where the material is, your contact details and a statement that you believe in good faith the use is not authorised. We may remove material and close repeat infringers' accounts.`,
                ],
            },
            { title: "Open source", blocks: ["Open-source components remain under their own licences. See [Open-Source Licences](/legal/open-source-licences)."] },
        ],
    },
    {
        slug: "open-source-licences",
        path: "/legal/open-source-licences",
        title: "Open-Source Licences",
        summary: "The main open-source packages the product is built with.",
        sections: [
            {
                title: "Packages",
                blocks: [
                    "These are the packages the application depends on directly, with the version in use and the licence each one declares. Each remains the property of its authors; the full licence text is published with the package.",
                    {
                        table: {
                            head: ["Package", "Version", "Licence"],
                            rows: licences.map((l) => [`[${l.name}](https://www.npmjs.com/package/${l.name})`, l.version, l.licence]),
                        },
                    },
                ],
            },
            contact("licensing"),
        ],
    },
    {
        slug: "payments",
        path: "/legal/payments",
        title: "Payments & Subscriptions",
        summary: "Plans, billing, cancellation and refunds.",
        sections: [
            {
                title: "Plans",
                blocks: [
                    {
                        table: {
                            head: ["Plan", "Billed monthly", "Yearly, per month"],
                            rows: [["Free", inr(0), inr(0)], ...PLANS.map((p) => [p.name, inr(p.monthly), inr(p.yearlyMonthly)])],
                        },
                    },
                    "Current limits and features are on the [pricing page](/pricing). The amount and any taxes shown at checkout are what you pay.",
                ],
            },
            {
                title: "Billing",
                blocks: [
                    {
                        list: [
                            "Payments are processed by Razorpay. Paid plans are charged in advance and renew automatically until cancelled.",
                            "By subscribing you authorise a recurring mandate. Your bank may notify you before each debit and you can revoke the mandate.",
                            "Add your GSTIN in billing settings to have it on your invoices.",
                            "If a payment fails, we may retry it and may move the workspace to the free tier.",
                            "Price changes apply from a later billing period, with at least 30 days' notice.",
                            "If a trial is offered, its length and terms are shown before you start.",
                        ],
                    },
                ],
            },
            {
                title: "Changes, cancellation and refunds",
                blocks: [
                    "Upgrades apply immediately with a pro-rated adjustment; downgrades apply from the next cycle. Cancel in billing settings. Refunds are covered by the [Refund Policy](/refund-policy).",
                ],
            },
            {
                title: "Charges from other providers",
                blocks: ["Costs charged by accounts you connect, such as Vapi, Twilio or AI providers, are billed by them and are not part of your ScalePods subscription."],
            },
            contact("billing"),
        ],
    },
];

export const legalDoc = (slug: string) => LEGAL_DOCS.find((d) => d.slug === slug);

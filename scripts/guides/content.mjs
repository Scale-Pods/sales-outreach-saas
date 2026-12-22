// Content of the three calling-setup guides. Edit here, then run: node scripts/guides/build.mjs
// Facts come from the ScalePods voice panel and its help articles. Provider prices are NOT stated, because they change:
// each guide tells the reader where to read the current price.

export const PLAN_TABLE = {
  head: ["", "Free", "Basic", "Growth", "Enterprise"],
  rows: [
    ["Outgoing AI calls", "100 in total", "1,200 / month", "30,000 / month", "150,000 / month"],
    ["Incoming AI calls", "100 in total", "1,200 / month", "30,000 / month", "150,000 / month"],
    ["Voice agents", "2", "6", "30", "Unlimited"],
    ["Campaigns", "1 in total", "3", "15", "Unlimited"],
    ["Test calls", "10", "Unlimited", "Unlimited", "Unlimited"],
    ["Calls per lead / follow-up window", "3 / 7 days", "6 / 14 days", "12 / 30 days", "30 / 60 days"],
    ["Transfer a live call to a human", "No", "Yes", "Yes", "Yes"],
  ],
};

export const GUIDES = [
  {
    file: "scalepods-guide-vapi-twilio.pdf",
    name: "Vapi + Twilio",
    tagline: "AI voice agents on Twilio phone numbers",
    recommended: "United States, United Kingdom and most other countries",
    what: [
      "<b>Vapi</b> runs the conversation: it listens (speech to text), thinks (an AI model) and speaks (text to speech). <b>Twilio</b> is the phone company: it gives you the number and carries the call. <b>ScalePods</b> sits on top: it builds your agent, runs your campaigns on a schedule, keeps your plan limits, and analyses every call.",
      "You own both accounts. ScalePods stores your keys encrypted and uses them only to do the setup you ask for.",
    ],
    steps: [
      "Create a Vapi account, add a card and turn on auto-reload ($5 then $10), so calls never stop at a zero balance.",
      "Copy your Vapi <b>private</b> API key into ScalePods (Voice, Agent studio, Setup).",
      "Create a Twilio account and connect it with its Account SID and Auth Token. Upgrade it by adding a card: trial accounts can only call numbers you have verified.",
      "Buy a Twilio number, or import one you already own. Some countries (UK, EU, Australia, India and others) need documents; ScalePods has a step-by-step wizard for them.",
      "Add your Anthropic or OpenAI key so ScalePods can analyse calls.",
      "Build an agent from a template or from scratch, deploy it to Vapi and press Call me.",
      "Upload leads, create a campaign (days, hours, time zone, attempts per lead) and launch.",
    ],
    pays: [
      ["ScalePods", "Your plan (platform, campaigns, analysis, logs). The same on every setup."],
      ["Vapi", "Call minutes and extra call lines. Every account starts with 4 lines; an extra line is about $10 a month on Vapi, and Vapi shows the exact charge first."],
      ["Twilio", "Call minutes and the monthly rent of each number. See twilio.com/pricing for the current rates."],
      ["Your AI provider", "A few cents per analysed call, billed by Anthropic or OpenAI."],
    ],
    worth: [
      "You call the US, UK or most other countries, where Twilio sells numbers.",
      "You want the widest choice of voices, languages and AI models.",
      "You are happy to own two vendor accounts, and want to grow the number of lines by buying them on Vapi.",
    ],
    notWorth: [
      "You call mainly in the Gulf (UAE, Saudi Arabia, Qatar, Kuwait, Bahrain, Oman): use the Maqsam setup, which gets you a local number there.",
      "You call mainly in India and want rupee billing and Hindi voices from one vendor: look at Dialnexa.",
      "You do not want to deal with two bills, or with Twilio's document checks in some countries.",
    ],
    limits: "Calls at the same time follow the lines you buy on Vapi (everyone starts at 4, up to 50 in ScalePods).",
    faq: [
      ["Is Twilio's trial enough?", "Only for testing: a trial account can only call numbers you have verified. Upgrade it before real campaigns."],
      ["Who do I pay for the calls?", "Vapi and Twilio, directly. ScalePods charges only your plan."],
      ["How do I get more calls at once?", "Buy concurrent call lines in Vapi, then raise the number in Voice, Campaigns, Calling settings, Get more call lines."],
    ],
  },
  {
    file: "scalepods-guide-dialnexa.pdf",
    name: "Dialnexa",
    tagline: "AI agent and phone number in one account, billed in rupees",
    recommended: "India",
    what: [
      "<b>Dialnexa</b> provides the AI agent and the phone number in a single account, so there is one vendor and one wallet, in rupees. <b>ScalePods</b> does the rest: it connects your key, checks your balance, buys the number, builds and deploys your agent, runs campaigns, brings back transcripts and analyses every call.",
      "Dialnexa also sells numbers outside India, so the setup can be used for other countries too. There is no Twilio in this setup.",
    ],
    steps: [
      "Sign up at Dialnexa and start <b>KYC</b> straight away (usually approved within one business day). Have ready your company's legal name, a registration proof (certificate of incorporation or Udyam) and a tax proof (GST certificate or business PAN) as PDF, PNG or JPG up to 5 MB. Add balance to your wallet.",
      "In Dialnexa open Settings, API Keys, copy the key and paste it in ScalePods (Verify and connect). ScalePods saves it encrypted and sets up the call-data link.",
      "ScalePods reads your wallet balance. Dialnexa does not share KYC status, so you press <b>My KYC is approved</b> once Dialnexa shows it.",
      "Search and buy your number inside ScalePods: choose the country, type (mobile, local or toll-free) and an optional city. The price is charged to your Dialnexa wallet.",
      "Add your Anthropic or OpenAI key for call analysis.",
      "Pick the language, a voice and an AI model, deploy to Dialnexa and press Call me.",
      "Upload leads, create a campaign and launch.",
    ],
    pays: [
      ["ScalePods", "Your plan. The same on every setup."],
      ["Dialnexa", "Everything on the phone side and the AI agent, from your Dialnexa wallet, in rupees: <b>number rental</b> (monthly, at the rate in your Dialnexa billing plan; Dialnexa lists a reference price per country; each number shows its list rate before you buy) and <b>calls</b> (per minute; Dialnexa shares no per-minute rate through its API, so check your plan; the exact cost of every call is read from Dialnexa and shown in Costs). KYC is done inside ScalePods. Calls stop at a zero balance, so ScalePods pauses your campaigns when it runs low (under about ₹50)."],
      ["Your AI provider", "A few cents per analysed call, billed by Anthropic or OpenAI."],
    ],
    worth: [
      "Your leads are in India and you want one vendor, one wallet and rupee billing.",
      "You want Hindi, Hinglish or other Indian-language voices, chosen by language.",
      "You want the real cost of every call from Dialnexa, shown in rupees in your logs.",
    ],
    notWorth: [
      "You need to hear a sample of a voice inside ScalePods: Dialnexa's API gives no audio, so you listen on Dialnexa's site or on a test call.",
      "You cannot wait for KYC (about one business day, longer if documents are rejected). Until it is approved a number can only call your own registered phone.",
      "You need a very large number of calls at the same time: the plan ceiling applies (below).",
    ],
    limits: "Dialnexa has no line limit, so ScalePods sets the calls at the same time by plan: Free 4, Basic 10, Growth 25, Enterprise 50. If Dialnexa turns calls away for being too many, ScalePods halves your setting automatically.",
    faq: [
      ["Do I need Twilio?", "No. Numbers are bought on Dialnexa, in India or in other countries."],
      ["Can a shared number answer calls?", "No. Shared numbers can only call out. Use your own number for incoming calls."],
      ["Why are transcripts missing?", "Press Set up call data on the Dialnexa card. Dialnexa sends each call's data once, so a call that ended while the link was down keeps no transcript."],
      ["Are Dialnexa costs exact?", "The rupee cost of each call is read from Dialnexa. Dollar figures use an approximate rate (₹85 to $1)."],
    ],
  },
  {
    file: "scalepods-guide-maqsam-vapi.pdf",
    name: "Vapi + Maqsam",
    tagline: "AI voice agents on a Gulf (GCC) phone number",
    recommended: "UAE, Saudi Arabia, Qatar, Kuwait, Bahrain and Oman",
    what: [
      "<b>Vapi</b> runs your AI agent. <b>Maqsam</b> is a Gulf telephony provider that gives you a local number in the UAE, Saudi Arabia, Qatar, Kuwait, Bahrain or Oman, connected to Vapi over a SIP trunk. Maqsam asks for your company's <b>trade licence from the country of the number</b> before it gives out a number and has to switch on the line for Vapi, and it offers no way for other apps to do either.",
      "So <b>ScalePods arranges the number for you</b>: you send one request, and our team gets the number from Maqsam and connects it to your own Vapi account. We take your Vapi details by e-mail, never in a ticket, and never ask for passwords.",
    ],
    steps: [
      "Create a Vapi account, add credits and connect your Vapi private key in ScalePods (steps 1 and 2), so you can build your agent.",
      "In step 3, press <b>Get my Maqsam number</b> and fill in the request once: company legal name, trade licence number, who issued it, a contact person and phone, the city, number type (landline, mobile, toll-free or any) and whether the agent calls out, answers, or both.",
      "Reply to our e-mail with a copy of your trade licence (PDF or photo) and your Vapi details. Never paste them into a form or ticket.",
      "While you wait, connect your AI key and build and deploy your agent. You do not need the number for that. To hear it before the number is ready, use “Talk to assistant” in your Vapi dashboard.",
      "We connect the number to your Vapi account. Then you can make a phone test call, create your campaign and launch.",
    ],
    pays: [
      ["ScalePods", "Your plan. The same on every setup."],
      ["Vapi", "The AI agent minutes, billed by Vapi from your credits. Measured for every call in ScalePods."],
      ["Maqsam", "The phone line (calls and the number), billed by Maqsam: <b>$50 per month for each number</b>, a <b>$300 monthly commitment</b> (unused money below $300 is lost, only the amount above $300 carries forward) and per-minute call rates (below). ScalePods shows an <b>estimate</b>, because Maqsam shares no billing data: each call is priced from the Maqsam rate table by the country dialled."],
    ],
    charges: true,
    worth: [
      "Your business is in the UAE, Saudi Arabia, Qatar, Kuwait, Bahrain or Oman and you want a local number there on your calls.",
      "You have a trade licence from that country ready.",
      "You prefer that ScalePods staff handle the Maqsam and Vapi connection for you.",
    ],
    notWorth: [
      "You do not want a $300 minimum commitment plus $50 for each number.",
      "You need a number today: the time depends on Maqsam's checks, so send the request early.",
      "You have no trade licence in the country of the number: Maqsam will not issue a number without it.",
      "You call only in other countries: Vapi + Twilio, or Dialnexa for India, is simpler.",
    ],
    limits: "Calls at the same time follow the lines you have on Vapi (everyone starts at 4, up to 50 in ScalePods).",
    rates: true,
    faq: [
      ["How long does the number take?", "It depends on Maqsam's checks. We e-mail you if we need anything."],
      ["Do you need my Vapi login?", "We ask for your Vapi details by e-mail, never in a ticket. We never need a password written anywhere in ScalePods."],
      ["What are Maqsam's fixed charges?", "$50 per month for each number and a $300 monthly commitment (if less than $300 is used in a month the rest is lost; only the amount above $300 carries forward), plus $0.02 per minute for connecting the number to the voice agent. Maqsam sets these; check your agreement for today's terms."],
      ["Where do I see Maqsam's prices?", "In the Maqsam step of the guide and under Costs, as a searchable per-minute table by country. Your Maqsam contract and invoice are the final word."],
      ["Is the Maqsam cost exact?", "No, it is an estimate from the rate table. The Vapi part is measured."],
    ],
  },
];

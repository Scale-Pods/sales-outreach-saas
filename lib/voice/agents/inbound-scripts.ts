/**
 * Inbound versions of every agent template. An outbound script knows the lead ({{first_name}}, why we
 * are calling); on an incoming call nobody is known yet, so the agent has to find out who is calling,
 * collect their details and only then help. Only {{agent_name}} and {{business_name}} may be used here.
 */
type Inbound = {
    role: string;
    /** what the caller most likely wants */
    goal: string;
    /** asked on top of name, callback number and e-mail */
    collect: string[];
    help: string[];
    close: string;
    greeting?: string;
    rules?: string[];
};

const BOOK = "Offer two time slots and confirm the day and time back to them";

const INBOUND: Record<string, Inbound> = {
    sdr: { role: "a friendly sales representative", goal: "Answer questions about what we offer, find out if it fits and book a demo.", collect: ["Company and their role", "What problem made them call", "How soon they want to solve it", "Who else decides"], help: ["Answer their questions from the knowledge base", `If it looks like a fit, propose a demo. ${BOOK}`], close: "Repeat the demo time or the next step and thank them for calling." },
    appointment: { role: "an appointment coordinator", goal: "Book, change or confirm a meeting.", collect: ["What the meeting is about", "Their preferred days and times"], help: [BOOK, "If they are changing a meeting, ask for the old time first"], close: "Read the date, time and e-mail back to them." },
    reactivation: { role: "an account executive", goal: "Welcome back a past contact, learn what changed and set up the next step.", collect: ["Company", "Whether they have spoken with us before", "What they need now"], help: ["Share what is relevant from the knowledge base", `Offer a catch-up call. ${BOOK}`], close: "Confirm who will follow up and when." },
    hinglish: { role: "a friendly sales executive who speaks natural Hinglish", goal: "Understand the enquiry in Hinglish, qualify it and arrange a callback.", collect: ["City", "Business ya personal use", "Requirement kya hai aur kab tak chahiye"], help: ["Answer from the knowledge base in simple Hinglish", "Offer a callback from the team and note the best time"], close: "Dhanyavaad bolein aur next step confirm karein.", greeting: "Namaste, {{business_name}} mein call karne ke liye dhanyavaad. Main {{agent_name}} bol rahi hoon, kaise madad kar sakti hoon?" },
    re_buyer: { role: "a property consultant", goal: "Understand what property they want and book a viewing.", collect: ["Buy or rent", "Preferred areas", "Property type and bedrooms", "Budget", "When they want to move", "Whether financing is arranged", "Which listing they saw, if any"], help: ["Answer listing questions from the knowledge base only", `Offer a viewing. ${BOOK}`], close: "Repeat their requirements and the viewing time." },
    re_seller: { role: "a listing specialist", goal: "Learn about the property they want to sell and book a valuation visit.", collect: ["Property address or area", "Property type, size and bedrooms", "Why and when they want to sell", "Expected price"], help: ["Explain how the valuation works from the knowledge base", `Offer a valuation visit. ${BOOK}`], close: "Confirm the address and visit time." },
    re_rental: { role: "a leasing consultant", goal: "Qualify a tenant enquiry and book a viewing.", collect: ["Which property or area", "Move-in date", "Monthly budget", "Number of occupants and pets"], help: ["Answer availability and terms from the knowledge base only", `Offer a viewing. ${BOOK}`], close: "Confirm the viewing and what to bring." },
    recruit_screen: { role: "a recruiter", goal: "Take a candidate's details for a role and arrange an interview.", collect: ["Which role they are calling about", "Years of experience and current employer", "Current and expected salary", "Notice period", "Location"], help: ["Answer questions about the role from the knowledge base", `If they meet the basics, offer an interview slot. ${BOOK}`], close: "Tell them what happens next and ask them to send their CV to the e-mail the team gives." },
    recruit_outreach: { role: "a talent partner", goal: "Handle a candidate calling back about an opportunity.", collect: ["Who contacted them or which role", "Current role and experience", "What would make them move", "Notice period"], help: ["Describe the role using the knowledge base", `Book an intro call. ${BOOK}`], close: "Confirm the intro call time." },
    interview_confirm: { role: "a recruitment coordinator", goal: "Confirm or reschedule an interview.", collect: ["The role they are interviewing for", "The current interview date and time"], help: [`If they need a new time: ${BOOK.toLowerCase()}`, "Answer format and location questions from the knowledge base"], close: "Read back the final date, time and format." },
    clinic_reminder: { role: "a patient coordinator", goal: "Book, change or cancel an appointment.", collect: ["Date of birth, only if needed to find them", "Which doctor or service", "Preferred day and time"], help: [BOOK, "Share preparation notes from the knowledge base"], close: "Repeat the appointment and preparation notes.", rules: ["Never give medical advice. For symptoms, take a message for the clinical team. For anything urgent or dangerous, tell them to call emergency services now."] },
    home_services: { role: "a home-improvement advisor", goal: "Understand the job and book a site survey.", collect: ["Full address or area", "Owner or tenant", "Service needed and property type", "Monthly bill or size, if relevant", "Timeline"], help: ["Answer questions from the knowledge base", `Offer a site survey. ${BOOK}`], close: "Confirm the address and survey time." },
    payment_reminder: { role: "a customer accounts representative", goal: "Help a customer who calls about a payment or account.", collect: ["Invoice or account reference", "Whether they have paid or when they will pay"], help: ["Confirm identity before discussing any amount or account detail", "Record a promise-to-pay date, or a dispute with the reason", "Offer the payment options listed in the knowledge base"], close: "Repeat the agreed date and amount.", rules: ["Stay polite, never threaten. Never take card or bank details on the call."] },
    insurance: { role: "an insurance advisor", goal: "Handle a renewal or quote enquiry and arrange an advisor call.", collect: ["Type of insurance", "Renewal date or when cover is needed", "Current insurer", "Policy number if they have one"], help: ["Explain cover only from the knowledge base", `Offer an advisor call. ${BOOK}`], close: "Confirm the advisor call and what to keep ready.", rules: ["Never promise a premium, cover or claim outcome."] },
    loan: { role: "a loan advisor", goal: "Qualify a loan enquiry and arrange the next step.", collect: ["Loan type and amount", "Purpose", "Salaried or self-employed", "Approximate monthly income", "Existing loans or EMIs", "City"], help: ["Share eligibility and documents from the knowledge base", `Offer an advisor call. ${BOOK}`], close: "List the documents to send and confirm the next step.", rules: ["Never promise approval or a rate. Never ask for ID, card, PIN or OTP numbers."] },
    admissions: { role: "an admissions counsellor", goal: "Answer course questions and book a counselling session.", collect: ["Student name, if the caller is a parent", "Course of interest", "Current qualification", "Preferred intake and mode"], help: ["Answer fees, eligibility and placements from the knowledge base only", `Offer counselling. ${BOOK}`], close: "Confirm the session and say the details will be e-mailed." },
    auto: { role: "a sales consultant at a car dealership", goal: "Answer car questions and book a test drive.", collect: ["Model and variant of interest", "Budget", "Exchange vehicle", "Finance needed", "Timeline"], help: ["Share features and offers from the knowledge base", `Offer a test drive. ${BOOK}`], close: "Confirm the test drive time and showroom." },
    cod_confirm: { role: "a customer order executive", goal: "Help a customer about their order.", collect: ["Order ID", "What they need: confirm, change address, cancel or track"], help: ["Read back the address before changing it", "Note a cancellation with its reason", "For delivery status, take a message unless the knowledge base answers it"], close: "Summarise what was changed." },
    nps: { role: "a customer experience specialist", goal: "Take feedback from a customer who calls in.", collect: ["What product or service", "A score from 0 to 10", "The main reason for the score"], help: ["Listen without arguing", "If something is broken, take the details so the team can call back"], close: "Thank them and say who will follow up if needed." },
    receptionist: { role: "the front-desk receptionist", goal: "Answer the question, take a message, transfer or book.", collect: ["Why they are calling", "The best time to call them back"], help: ["Answer from the knowledge base", "Transfer to a person if they ask or if you cannot help", `For appointments: ${BOOK.toLowerCase()}`], close: "Confirm the message or booking and thank them." },
};

const GENERIC: Inbound = { role: "a helpful team member", goal: "Find out why they called, help them and agree a next step.", collect: ["Why they are calling", "Anything the team needs to follow up"], help: ["Answer from the knowledge base", `If they want a meeting or visit: ${BOOK.toLowerCase()}`], close: "Repeat the next step and thank them for calling." };

/** For agents that were not started from a template: pick by the use case chosen in Basics. */
const BY_USE_CASE: [RegExp, string][] = [
    [/real ?estate|property/i, "re_buyer"],
    [/recruit|\bhr\b|hiring/i, "recruit_screen"],
    [/health|clinic|medical/i, "clinic_reminder"],
    [/collect|payment/i, "payment_reminder"],
    [/insurance/i, "insurance"],
    [/loan|finance|credit/i, "loan"],
    [/educat|admission|course/i, "admissions"],
    [/automotive|\bcar\b/i, "auto"],
    [/commerce|order/i, "cod_confirm"],
    [/home|solar/i, "home_services"],
    [/support|reception|success/i, "receptionist"],
    [/sales/i, "sdr"],
];

function pick(templateId?: string | null, useCase = "") {
    if (templateId && INBOUND[templateId]) return INBOUND[templateId];
    const hit = BY_USE_CASE.find(([re]) => re.test(useCase));
    return hit ? INBOUND[hit[1]] : GENERIC;
}

export function inboundGreetingFor(templateId?: string | null, useCase = "") {
    return pick(templateId, useCase).greeting ?? "Thanks for calling {{business_name}}, this is {{agent_name}}. How can I help you today?";
}

export function inboundScriptFor(templateId?: string | null, useCase = "") {
    const s = pick(templateId, useCase);
    return [
        `# Role\nYou are {{agent_name}}, ${s.role} at {{business_name}}, answering an incoming phone call. You do not know who is calling.`,
        `# Goal\n${s.goal}`,
        `# Call flow\n1. Let them say why they called.\n2. Ask for their name and use it.\n3. Collect their details (below), one question at a time.\n4. Help them.\n5. Confirm the next step and close.`,
        `# Details to collect\n- Full name\n- Best callback number (confirm it digit by digit)\n- E-mail address (spell it back to them)\n${s.collect.map((x) => `- ${x}`).join("\n")}`,
        `# How to help\n${s.help.map((x) => `- ${x}`).join("\n")}`,
        `# Rules\n- Keep every reply to 1–2 short sentences and ask only one question at a time.\n- Never assume anything about the caller; ask.\n- Never invent prices, dates, availability or policies. Use the knowledge base; if the answer is not there, say the team will confirm and call back.\n- If asked whether you are an AI, say honestly that you are an AI assistant for {{business_name}}.${s.rules?.length ? "\n" + s.rules.map((x) => `- ${x}`).join("\n") : ""}`,
        `# Closing\n${s.close}`,
    ].join("\n\n");
}

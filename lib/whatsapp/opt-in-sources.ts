/** The ways someone can have agreed to WhatsApp messages, in the words a salesperson would use. */
export const OPT_IN_SOURCES = {
    website_form: "Ticked a box on our website or form",
    ad_form: "Filled an ad's lead form that said so",
    whatsapp: "Asked us on WhatsApp",
    phone_call: "Said yes on a phone call",
    in_person: "Said yes in person or signed a paper",
    customer: "Existing customer who agreed to messages",
    other: "Another way",
} as const;

export type OptInSource = keyof typeof OPT_IN_SOURCES;

export const isOptInSource = (v: unknown): v is OptInSource => typeof v === "string" && Object.prototype.hasOwnProperty.call(OPT_IN_SOURCES, v);

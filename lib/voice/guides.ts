import type { VoiceStack } from "./stack";

/**
 * The calling-setup guides (PDFs in public/guides, built by scripts/guides/build.mjs) and the short
 * "is it worth it" notes shown next to them in the app, on the landing page and on the pricing page.
 * Provider prices are never quoted here: they change, and the guides say where to read them.
 */
export type SetupGuide = {
    pdf: string;
    recommendedFor: string;
    pay: string;
    /** Maqsam only: the fixed charges to read before choosing */
    charges?: string[];
    fit: string[];
    think: string[];
};

export const GUIDES: Record<VoiceStack, SetupGuide> = {
    twilio_vapi: {
        pdf: "/guides/scalepods-guide-vapi-twilio.pdf",
        recommendedFor: "United States, United Kingdom and most other countries",
        pay: "Vapi and Twilio bill you directly (minutes, number rent, extra call lines).",
        fit: ["You call the US, UK or most other countries", "You want the widest choice of voices and AI models", "You are fine owning two vendor accounts"],
        think: ["You call mainly in the Gulf or India, where the other setups fit better", "You want a single bill", "Your country needs Twilio's document checks and you want to avoid them"],
    },
    maqsam_vapi: {
        pdf: "/guides/scalepods-guide-maqsam-vapi.pdf",
        recommendedFor: "the Gulf: UAE, Saudi Arabia, Qatar, Kuwait, Bahrain and Oman",
        pay: "Vapi bills the AI agent; Maqsam bills the line. ScalePods estimates the Maqsam part from its rate table.",
        charges: ["$50 per month for each phone number", "$300 monthly commitment with Maqsam: if less than $300 is used in a month the rest is lost, and only the amount above $300 carries forward to the next month", "$0.02 per minute on top of the call rate, to connect the number to the voice agent (Maqsam keeps it)", "Vapi is separate and pay as you go: the more calls your agent makes, the more you pay Vapi"],
        fit: ["Your business is in the UAE, Saudi Arabia, Qatar, Kuwait, Bahrain or Oman", "You want a local number in one of those countries", "You have a trade licence from that country and want us to connect the number for you"],
        think: ["You need a number today: it depends on Maqsam's checks", "You do not want a $300 monthly commitment and $50 per month for each number", "You have no trade licence in the country of the number", "You call only in other countries"],
    },
    dialnexa: {
        pdf: "/guides/scalepods-guide-dialnexa.pdf",
        recommendedFor: "India",
        pay: "One Dialnexa wallet in rupees covers the agent, the calls and the number rental. You see each number's list rate before buying, and the exact cost of every call is read from Dialnexa.",
        fit: ["Your leads are in India", "You want Hindi or Hinglish voices from one vendor", "You want rupee billing and one wallet"],
        think: ["You need to hear voice samples inside ScalePods (Dialnexa gives none)", "You cannot wait for KYC (about one business day)", "You need many calls at once: your plan sets a ceiling of 4, 10, 25 or 50"],
    },
};

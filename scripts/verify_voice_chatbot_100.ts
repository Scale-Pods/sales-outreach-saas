import { searchHelpCenterKb } from "../lib/ai/kb/search";
import { validateNavRouteForRole } from "../lib/ai/core/registry";

// [question, any-of expected slugs (top 3), fact that must appear in the top 3 text]
const Q: [string, string[], string][] = [
// ---- Dialnexa (50)
["which setup do i get if i call indian leads", ["voice-which-setup", "voice-setup-india-dialnexa"], "Dialnexa"],
["how do i set up dialnexa from scratch", ["voice-setup-india-dialnexa"], "KYC"],
["where do i find my dialnexa api key", ["voice-setup-india-dialnexa", "voice-dialnexa-troubleshooting"], "API Keys"],
["i clicked verify and connect but guide is not moving to next step", ["voice-dialnexa-troubleshooting"], "reload"],
["dialnexa says api key rejected", ["voice-dialnexa-troubleshooting"], "rejected"],
["country dropdown is empty when buying a number", ["voice-dialnexa-numbers-countries", "voice-dialnexa-troubleshooting"], "India"],
["can i buy a dialnexa number in another country", ["voice-dialnexa-numbers-countries"], "other countries"],
["do i need twilio with dialnexa", ["voice-dialnexa-numbers-countries", "voice-setup-india-dialnexa"], "never need Twilio"],
["how do i buy a phone number on dialnexa", ["voice-dialnexa-numbers-countries", "voice-setup-india-dialnexa"], "Buy"],
["why is kyc warning showing for india only", ["voice-dialnexa-numbers-countries"], "India"],
["what is a shared number on dialnexa", ["voice-dialnexa-numbers-countries", "voice-setup-india-dialnexa"], "Shared numbers can only call out"],
["buying number failed insufficient balance", ["voice-dialnexa-numbers-countries", "voice-setup-india-dialnexa", "voice-dialnexa-troubleshooting"], "balance"],
["compliance id for indian number", ["voice-dialnexa-numbers-countries", "voice-setup-india-dialnexa"], "compliance"],
["what documents does dialnexa kyc need", ["voice-setup-india-dialnexa"], "GST"],
["how long does dialnexa kyc take", ["voice-setup-india-dialnexa", "voice-faq-maqsam-dialnexa"], "business day"],
["why do i have to confirm kyc myself", ["voice-faq-maqsam-dialnexa", "voice-setup-india-dialnexa"], "My KYC is approved"],
["how do i choose a voice for my dialnexa agent", ["voice-dialnexa-voices-models"], "language"],
["can i listen to the voice before choosing on dialnexa", ["voice-dialnexa-voices-models"], "no sample audio"],
["why is there no play button for voices", ["voice-dialnexa-voices-models"], "sample audio"],
["what does recommended mean on voices", ["voice-dialnexa-voices-models"], "best two per gender"],
["how to make agent speak hindi on dialnexa", ["voice-dialnexa-voices-models"], "Hindi"],
["hinglish voice setup", ["voice-dialnexa-voices-models"], "Hinglish"],
["what is quick setup in voice picker", ["voice-dialnexa-voices-models"], "Quick setup"],
["filter voices by gender and accent", ["voice-dialnexa-voices-models"], "filters"],
["which ai model should i pick on dialnexa", ["voice-dialnexa-voices-models"], "Best quality"],
["what is the best quality model tag", ["voice-dialnexa-voices-models"], "slower"],
["ring time range for dialnexa", ["voice-dialnexa-behaviour"], "10 to 60"],
["max call duration on dialnexa", ["voice-dialnexa-behaviour"], "60 minutes"],
["silence timeout limit dialnexa 15 30", ["voice-dialnexa-behaviour"], "15 to 30"],
["background sound options for dialnexa agent", ["voice-dialnexa-behaviour"], "Office"],
["will my schedule and calling hours work on dialnexa", ["voice-dialnexa-behaviour", "voice-setup-india-dialnexa", "voice-plans-all-setups"], "same"],
["why does last step still show vapi cost for dialnexa", ["voice-dialnexa-behaviour", "voice-dialnexa-costs"], "rupees"],
["how much does a dialnexa call cost", ["voice-dialnexa-costs"], "rupees"],
["where do i see my dialnexa balance", ["voice-dialnexa-costs"], "wallet balance"],
["cost per call in rupees", ["voice-dialnexa-costs"], "₹"],
["why is call cost zero", ["voice-dialnexa-costs", "voice-dialnexa-troubleshooting"], "billing"],
["is dialnexa cost exact or estimate", ["voice-dialnexa-costs"], "measured"],
["dollar conversion rate for dialnexa costs", ["voice-dialnexa-costs"], "85"],
["does number rent show in per call cost", ["voice-dialnexa-costs"], "rent"],
["transcripts are missing for dialnexa calls", ["voice-dialnexa-call-data", "voice-dialnexa-troubleshooting"], "Set up call data"],
["what is the set up call data button", ["voice-dialnexa-call-data"], "Set up call data"],
["how does sentiment analysis work for dialnexa", ["voice-dialnexa-call-data"], "sentiment"],
["what is call data link is on", ["voice-dialnexa-call-data"], "Call data link is on"],
["dialnexa webhook not working", ["voice-dialnexa-call-data"], "webhook"],
["why are unanswered calls not analysed", ["voice-dialnexa-call-data"], "nothing to read"],
["do plan limits apply to dialnexa", ["voice-plans-all-setups"], "same"],
["how many agents on free plan dialnexa", ["voice-plans-all-setups", "voice-plans"], "2"],
["is there a difference between plans for dialnexa and twilio", ["voice-plans-all-setups"], "identical"],
["agent deployed but call does not start on dialnexa", ["voice-dialnexa-troubleshooting"], "balance"],
["campaign is not calling on dialnexa", ["voice-dialnexa-troubleshooting", "voice-not-calling"], "campaign"],
["can i use dialnexa agent with twilio number", ["voice-dialnexa-numbers-countries", "voice-faq-maqsam-dialnexa", "voice-which-setup"], "yet"],
// ---- Maqsam (50)
["i am in dubai which voice setup do i get", ["voice-which-setup", "voice-setup-uae-maqsam"], "Maqsam"],
["how do i get a maqsam number", ["voice-setup-uae-maqsam", "voice-maqsam-number-request"], "request"],
["why cant i buy a maqsam number myself", ["voice-faq-maqsam-dialnexa", "voice-setup-uae-maqsam"], "trade licence"],
["what do i need for maqsam kyc", ["voice-maqsam-number-request", "voice-setup-uae-maqsam"], "trade licence"],
["where do i send my trade licence", ["voice-maqsam-number-request", "voice-faq-maqsam-dialnexa", "voice-setup-uae-maqsam"], "reply"],
["do you need my vapi password for maqsam", ["voice-faq-maqsam-dialnexa", "voice-setup-uae-maqsam"], "never ask"],
["how long does maqsam number take", ["voice-faq-maqsam-dialnexa", "voice-maqsam-number-request", "voice-setup-uae-maqsam"], "Maqsam"],
["can i send the maqsam request twice", ["voice-maqsam-number-request"], "only once"],
["i already have my own maqsam sip details", ["voice-setup-uae-maqsam", "voice-faq-maqsam-dialnexa"], "SIP"],
["maqsam rates per minute", ["voice-maqsam-rates"], "per minute"],
["where can i see maqsam pricing", ["voice-maqsam-rates"], "Costs"],
["how much does it cost to call india from uae maqsam", ["voice-maqsam-rates"], "India (91)"],
["maqsam rate for saudi arabia", ["voice-maqsam-rates"], "966"],
["what currency are maqsam rates in", ["voice-maqsam-rates"], "currency"],
["are maqsam rates usd or aed", ["voice-maqsam-rates"], "US dollars"],
["who updates the maqsam price list", ["voice-maqsam-rates"], "developer portal"],
["maqsam rates look out of date", ["voice-maqsam-rates"], "ticket"],
["how do i search a country in maqsam rate table", ["voice-maqsam-rates"], "search box"],
["what does the range column mean in maqsam rates", ["voice-maqsam-rates"], "Range"],
["are maqsam inbound calls on the rate sheet", ["voice-maqsam-rates", "voice-maqsam-costs"], "incoming"],
["which dial code is used when several match", ["voice-maqsam-rates"], "longest"],
["maqsam cost estimate how is it calculated", ["voice-maqsam-rates", "voice-maqsam-costs"], "estimate"],
["is maqsam cost measured or estimated", ["voice-maqsam-costs"], "Estimated"],
["what is the maqsam phone line card", ["voice-maqsam-costs"], "Maqsam phone line"],
["who bills me for maqsam minutes", ["voice-maqsam-costs", "voice-faq-maqsam-dialnexa"], "Maqsam"],
["what is number rent per month maqsam", ["voice-maqsam-costs"], "rent"],
["why does vapi cost show but maqsam is estimated", ["voice-maqsam-costs"], "Measured"],
["do unanswered calls add maqsam minutes", ["voice-maqsam-costs"], "nobody answered"],
["does the maqsam estimate match my invoice", ["voice-maqsam-costs", "voice-maqsam-rates"], "invoice"],
["can staff see my maqsam cost", ["voice-maqsam-costs"], "developer portal"],
["do plan limits apply on maqsam", ["voice-plans-all-setups"], "same"],
["are maqsam plans same as twilio", ["voice-plans-all-setups", "voice-setup-uae-maqsam"], "same"],
["what is different between twilio maqsam and dialnexa", ["voice-setup-who-does-what", "voice-plans-all-setups"], "Who"],
["who does what in uae setup", ["voice-setup-who-does-what", "voice-setup-uae-maqsam"], "Maqsam"],
["scheduler for maqsam campaigns", ["voice-setup-uae-maqsam", "voice-campaigns"], "schedules"],
["can maqsam number take inbound calls", ["voice-setup-uae-maqsam", "voice-maqsam-number-request"], "inbound"],
["what city options for maqsam number", ["voice-maqsam-number-request"], "Dubai"],
["which number types can i request landline mobile", ["voice-maqsam-number-request"], "toll-free"],
["maqsam request form fields", ["voice-maqsam-number-request"], "Contact person"],
["what happens after i send the maqsam request", ["voice-maqsam-number-request", "voice-setup-uae-maqsam"], "connect"],
["can i keep building agent while waiting for maqsam number", ["voice-maqsam-number-request", "voice-setup-uae-maqsam"], "wait"],
["the maqsam step is green how do i continue", ["voice-setup-uae-maqsam"], "phone test call"],
["how do i erase everything and start fresh", ["voice-reset-workspace"], "ERASE EVERYTHING"],
["delete all my data and api keys", ["voice-reset-workspace"], "Danger zone"],
["who can reset the workspace", ["voice-reset-workspace"], "owner"],
["does reset delete my subscription", ["voice-reset-workspace"], "plan"],
["after reset will the voice guide restart", ["voice-reset-workspace"], "first question"],
["does erase remove my vapi account", ["voice-reset-workspace"], "Not touched"],
["dialnexa concurrency limit how many calls at once", ["voice-call-lines", "voice-plans-all-setups"], "Basic 10"],
["how many simultaneous calls on dialnexa free plan", ["voice-call-lines", "voice-plans-all-setups"], "Free 4"],
["do i need to buy call lines for dialnexa", ["voice-call-lines"], "nothing to buy"],
["why did my dialnexa campaign pause", ["voice-call-lines"], "balance"],
["dialnexa balance low campaigns paused", ["voice-call-lines"], "pause"],
["calling speed lowered automatically dialnexa", ["voice-call-lines"], "halves"],
["can a us company use dialnexa", ["voice-which-setup", "voice-dialnexa-numbers-countries"], "pick Dialnexa"],
["can i choose my own voice setup instead of the recommended one", ["voice-which-setup"], "recommendation, not a rule"],
["can an indian company use vapi and twilio", ["voice-which-setup"], "Vapi + Twilio"],
["what does recommended setup mean for my country", ["voice-which-setup"], "Recommended"],
["where can i read about vapi twilio dialnexa and maqsam before choosing", ["voice-which-setup"], "scalepods-guide-dialnexa.pdf"],
["is there a pdf guide for maqsam", ["voice-which-setup"], "scalepods-guide-maqsam-vapi.pdf"],
["which voice setup is worth it for me", ["voice-which-setup"], "worth it"],
["i want to switch from twilio to maqsam", ["voice-which-setup"], "Change answers"],
["which plan has transfer to human", ["voice-plans-all-setups", "voice-plans"], "Transfer"],
];

async function main() {
  let pass = 0; const fails: string[] = [];
  const dn = Q.filter((_, i) => i < 50), mq = Q.slice(50);
  const run = async (list: typeof Q) => { let p = 0;
    for (const [q, slugs, fact] of list) {
      const hits = await searchHelpCenterKb(q, { skipDb: !process.env.KB_FROM_DB, limit: 3 });
      const got = hits.map((h) => h.slug);
      const slugOk = got.some((s) => slugs.includes(s));
      const factOk = hits.some((h) => (h.title + h.summary + h.content_md).toLowerCase().includes(fact.toLowerCase()));
      if (slugOk && factOk) p++; else fails.push(`${slugOk ? "FACT" : "SLUG"} | ${q} | want ${slugs[0]} | got ${got.join(", ")}${slugOk ? " | missing: " + fact : ""}`);
    } return p; };
  const a = await run(dn), b = await run(mq);
  console.log(`Dialnexa ${a}/${dn.length}  Maqsam-and-reset ${b}/${mq.length}  total ${Q.length}`);
  console.log(fails.join("\n"));
  const { BUNDLED_HELP_ARTICLES } = await import("../lib/ai/kb/articles");
  const bad = BUNDLED_HELP_ARTICLES.filter((x) => !validateNavRouteForRole(x.app_route, "owner").allowed).map((x) => `${x.slug} ${x.app_route}`);
  console.log("articles", BUNDLED_HELP_ARTICLES.length, "bad routes:", bad.length ? bad.join("; ") : "none");
}
main();

/**
 * The fixed lists the template editor offers. No server imports: this file runs in the browser.
 *
 * Language codes: Meta's supported template languages, as listed by Telesign's copy of them
 * (developer.telesign.com, "Supported languages for WhatsApp templates", read December 2026).
 * Meta keeps adding regional variants; a missing one can be added here.
 */
export const LANGUAGES: [code: string, name: string][] = [
    ["en", "English"], ["en_US", "English (US)"], ["en_GB", "English (UK)"], ["hi", "Hindi"],
    ["af", "Afrikaans"], ["sq", "Albanian"], ["ar", "Arabic"], ["az", "Azerbaijani"], ["bn", "Bengali"], ["bg", "Bulgarian"],
    ["ca", "Catalan"], ["zh_CN", "Chinese (China)"], ["zh_HK", "Chinese (Hong Kong)"], ["zh_TW", "Chinese (Taiwan)"],
    ["hr", "Croatian"], ["cs", "Czech"], ["da", "Danish"], ["nl", "Dutch"], ["et", "Estonian"], ["fil", "Filipino"],
    ["fi", "Finnish"], ["fr", "French"], ["ka", "Georgian"], ["de", "German"], ["el", "Greek"], ["gu", "Gujarati"],
    ["ha", "Hausa"], ["he", "Hebrew"], ["hu", "Hungarian"], ["id", "Indonesian"], ["ga", "Irish"], ["it", "Italian"],
    ["ja", "Japanese"], ["kn", "Kannada"], ["kk", "Kazakh"], ["rw_RW", "Kinyarwanda"], ["ko", "Korean"],
    ["ky_KG", "Kyrgyz (Kyrgyzstan)"], ["lo", "Lao"], ["lv", "Latvian"], ["lt", "Lithuanian"], ["mk", "Macedonian"],
    ["ms", "Malay"], ["ml", "Malayalam"], ["mr", "Marathi"], ["nb", "Norwegian"], ["fa", "Persian"], ["pl", "Polish"],
    ["pt_BR", "Portuguese (Brazil)"], ["pt_PT", "Portuguese (Portugal)"], ["pa", "Punjabi"], ["ro", "Romanian"],
    ["ru", "Russian"], ["sr", "Serbian"], ["sk", "Slovak"], ["sl", "Slovenian"], ["es", "Spanish"],
    ["es_AR", "Spanish (Argentina)"], ["es_MX", "Spanish (Mexico)"], ["es_ES", "Spanish (Spain)"], ["sw", "Swahili"],
    ["sv", "Swedish"], ["ta", "Tamil"], ["te", "Telugu"], ["th", "Thai"], ["tr", "Turkish"], ["uk", "Ukrainian"],
    ["ur", "Urdu"], ["uz", "Uzbek"], ["vi", "Vietnamese"], ["zu", "Zulu"],
];

export const languageName = (code: string) => LANGUAGES.find(([c]) => c === code)?.[1] ?? code;

/** Country dialling codes for call buttons. */
export const DIAL_CODES: [iso: string, dial: string, name: string][] = [
    ["IN", "91", "India"], ["US", "1", "United States"], ["GB", "44", "United Kingdom"], ["AE", "971", "United Arab Emirates"],
    ["AR", "54", "Argentina"], ["AT", "43", "Austria"], ["AU", "61", "Australia"], ["BD", "880", "Bangladesh"], ["BE", "32", "Belgium"],
    ["BH", "973", "Bahrain"], ["BR", "55", "Brazil"], ["CA", "1", "Canada"], ["CH", "41", "Switzerland"], ["CL", "56", "Chile"],
    ["CN", "86", "China"], ["CO", "57", "Colombia"], ["CZ", "420", "Czechia"], ["DE", "49", "Germany"], ["DK", "45", "Denmark"],
    ["EG", "20", "Egypt"], ["ES", "34", "Spain"], ["FI", "358", "Finland"], ["FR", "33", "France"], ["GH", "233", "Ghana"],
    ["GR", "30", "Greece"], ["HK", "852", "Hong Kong"], ["HU", "36", "Hungary"], ["ID", "62", "Indonesia"], ["IE", "353", "Ireland"],
    ["IL", "972", "Israel"], ["IT", "39", "Italy"], ["JO", "962", "Jordan"], ["JP", "81", "Japan"], ["KE", "254", "Kenya"],
    ["KR", "82", "South Korea"], ["KW", "965", "Kuwait"], ["LK", "94", "Sri Lanka"], ["MA", "212", "Morocco"], ["MX", "52", "Mexico"],
    ["MY", "60", "Malaysia"], ["NG", "234", "Nigeria"], ["NL", "31", "Netherlands"], ["NO", "47", "Norway"], ["NP", "977", "Nepal"],
    ["NZ", "64", "New Zealand"], ["OM", "968", "Oman"], ["PE", "51", "Peru"], ["PH", "63", "Philippines"], ["PK", "92", "Pakistan"],
    ["PL", "48", "Poland"], ["PT", "351", "Portugal"], ["QA", "974", "Qatar"], ["RO", "40", "Romania"], ["RU", "7", "Russia"],
    ["SA", "966", "Saudi Arabia"], ["SE", "46", "Sweden"], ["SG", "65", "Singapore"], ["TH", "66", "Thailand"], ["TR", "90", "Turkey"],
    ["TW", "886", "Taiwan"], ["TZ", "255", "Tanzania"], ["UA", "380", "Ukraine"], ["UG", "256", "Uganda"], ["VN", "84", "Vietnam"],
    ["ZA", "27", "South Africa"],
];

/** "+919876543210" → the country it most likely belongs to and the rest of the number. */
export function splitPhone(phone: string, preferred?: string): { iso: string; local: string } {
    const digits = String(phone || "").replace(/[^\d+]/g, "");
    const chosen = DIAL_CODES.find(([iso]) => iso === preferred);
    if (chosen && (!digits || digits.startsWith(`+${chosen[1]}`))) return { iso: chosen[0], local: digits.slice(chosen[1].length + 1) };
    if (!digits.startsWith("+")) return { iso: chosen?.[0] ?? "IN", local: digits };
    const match = [...DIAL_CODES].sort((a, b) => b[1].length - a[1].length).find(([, dial]) => digits.startsWith(`+${dial}`));
    return match ? { iso: match[0], local: digits.slice(match[1].length + 1) } : { iso: chosen?.[0] ?? "IN", local: digits.slice(1) };
}

/** A whole number from the chosen country and what was typed; empty stays empty. */
export function joinPhone(iso: string, local: string): string {
    const digits = local.replace(/\D/g, "");
    const dial = DIAL_CODES.find(([c]) => c === iso)?.[1] ?? "91";
    return digits ? `+${dial}${digits}` : "";
}

/** How long Meta keeps trying to deliver, per category (seconds). */
export const TTL_CHOICES: Record<"AUTHENTICATION" | "UTILITY" | "MARKETING", number[]> = {
    AUTHENTICATION: [30, 60, 120, 180, 300, 600, 900],
    UTILITY: [30, 60, 300, 900, 1800, 3600, 10_800, 21_600, 43_200],
    MARKETING: [43_200, 86_400, 259_200, 604_800, 1_209_600, 2_592_000],
};

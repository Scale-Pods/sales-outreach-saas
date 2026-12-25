/** What a column holds, going by its header alone. No phone rules or spreadsheet code, so any page can use it. */
import { visibleText } from "./text";

/** "Mobile No. (with country code)" → "mobile_no", "E-mail ID" → "email_id". */
export function headerSlug(header: string): string {
    const slug = visibleText(header)
        .slice(0, 200)
        .replace(/\([^)]*\)/g, " ")
        .replace(/([a-z])([A-Z])/g, "$1_$2")
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "_")
        .replace(/^_+|_+$/g, "");
    return slug.replace(/(^|_)e_mail(?=_|$)/g, "$1email").replace(/(^|_)whats_app(?=_|$)/g, "$1whatsapp");
}

/** Someone else's number or name: a message meant for the lead must not go to, or greet, their family or a referrer. */
export const OTHER_PERSON = /(?:^|_)(wife|husband|spouse|father|mother|parents?|emergency|referr?ed|referr?al|referr?er|reference|manager|assistant|guardian|nominee)(?:_?s)?(?=_|$)/;

/** The person's whole name, said plainly: "Name", "Full name", "Customer name", "Contact person". */
const WHOLE_NAME = /^(?:name|names|full_?name|(?:contact|customer|client|lead|person|prospect|candidate|student|patient|guest|member|user|owner|founder|decision_maker|poc|employee|emp|staff|buyer|borrower|applicant|account_holder|card_?holder|policy_?holder|insured|subscriber|attendee|participant|delegate|consumer|caller|tenant|resident|driver|vendor|supplier|partner|doctor|director|recipient|receiver|party)(?:_person)?(?:_full)?_?names?|contact_person|poc|name_of_(?:the_)?(?:person|customer|client|lead|contact|employee|buyer|applicant|student|patient|member)|nombre|nom|nome|naam|naam_?e|isim)$/;
/** Things that have a name and aren't the person. */
const NOT_A_PERSON = /(?:^|_)(?:company|business|firm|organi[sz]ation|org|brand|shop|store|product|item|sku|project|plan|package|file|sheet|tab|campaign|template|domain|site|website|city|state|country|region|area|street|road|building|society|branch|bank|school|college|university|department|dept|team|event|course|batch|class|model|vehicle|property|invoice|report|account|group|list|user_?id|login|screen|nick|pet|first|last|middle|sur|family|given|maiden|agent|assigned|sales|rep|executive|created|updated|added|source|column|field|host|server|device|category|type|status|stage)(?=_|$)/;

/** A column holding whole names, whatever the file calls it: "Employee Name", "customer_name", "employeeName", "Buyer name". */
export function isFullNameHeader(header: string): boolean {
    const slug = headerSlug(header);
    if (OTHER_PERSON.test(slug) || slug === "username") return false;
    if (WHOLE_NAME.test(slug)) return true;
    return /_names?(?:_\d)?$/.test(slug) && !NOT_A_PERSON.test(slug);
}
/** …said so plainly that it wins over another "… name" column. */
export const isPlainNameHeader = (header: string) => WHOLE_NAME.test(headerSlug(header));

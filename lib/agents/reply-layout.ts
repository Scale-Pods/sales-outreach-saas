/**
 * How an AI reply is laid out before it is saved or sent, so it reads well by default whatever the
 * model returned: greeting on its own line, short paragraphs, one item per line, the closing question
 * apart and a tidy sign-off. It only moves line breaks and drops markdown: the words stay as written.
 * Pure: no database or network.
 */

const GREETING = /^((?:hi|hello|hey|dear)\b[^,!\n]{0,40}[,!])[ \t]*/i;
const CLOSING = /^(?:best|best regards|best wishes|regards|kind regards|warm regards|thanks|thank you|many thanks|thanks so much|cheers|sincerely)[,!.]?$/i;
const BULLET = /^[ \t]*(?:[•‣◦]|[-*–][ \t])[ \t]*/;
const LISTED = /^(?:• |\d{1,2}[.)] )/;
// a full stop after one of these doesn't end a sentence
const ABBREVIATION = /(?:^|[\s(])(?:e\.g|i\.e|etc|vs|mr|mrs|ms|dr|prof|inc|ltd|co|no|approx|st)\.$/i;

function sentences(paragraph: string): string[] {
    const out: string[] = [];
    for (const piece of paragraph.split(/(?<=[.!?？।])[ \t]+(?=["'(“]?[\p{Lu}\p{Lo}\p{N}$₹€£])/u)) {
        if (out.length && ABBREVIATION.test(out[out.length - 1])) out[out.length - 1] += ` ${piece}`;
        else out.push(piece);
    }
    return out;
}

/** A dense paragraph becomes paragraphs of at most two sentences, with its closing question on its own. */
function breakUp(paragraph: string, dense: number): string[] {
    if (paragraph.includes("\n") || LISTED.test(paragraph)) return [paragraph];
    const all = sentences(paragraph);
    // a question to them stands apart from a long paragraph, whether it opens or closes it
    const asks = (s: string) => /[?？]["')”]?$/.test(s);
    const long = all.length > 1 && paragraph.length > dense / 2;
    const first = long && asks(all[0]) ? [all.shift()!] : [];
    const last = long && all.length > 1 && asks(all[all.length - 1]) ? [all.pop()!] : [];
    const rest: string[] = [];
    if (all.join(" ").length > dense) for (let i = 0; i < all.length; i += 2) rest.push(all.slice(i, i + 2).join(" "));
    else if (all.length) rest.push(all.join(" "));
    return [...first, ...rest, ...last];
}

/** Markdown the reader would see as symbols, and lists written any other way, become "• " lines. */
function lines(text: string): string {
    return String(text || "")
        .replace(/\r\n?/g, "\n")
        .replace(/\*\*([^*\n]+)\*\*/g, "$1")
        .replace(/__([^_\n]+)__/g, "$1")
        .replace(/^[ \t]*#{1,6}[ \t]+/gm, "")
        // a list written on one line: "Includes: • one • two"
        .replace(/^(?=(?:[^•\n]*•){2})[^\n]*$/gm, (line) => line.replace(/[ \t]*•[ \t]*/g, "\n• ").trim())
        .split("\n")
        .map((line) => (BULLET.test(line) ? `• ${line.replace(BULLET, "")}` : line.trim()))
        .join("\n");
}

/** Blank lines around each list, and between paragraphs only one. */
function paragraphs(text: string): string[] {
    const out: string[][] = [];
    let open = false;
    for (const line of text.split("\n")) {
        if (!line) {
            open = false;
            continue;
        }
        const last = out[out.length - 1];
        if (open && LISTED.test(line) === LISTED.test(last[last.length - 1])) last.push(line);
        else out.push([line]);
        open = true;
    }
    return out.map((block) => block.join("\n"));
}

/** The sign-off with a closing above it, in English mail only, and never a second closing. */
export function signOffBlock(signOff: string, english: boolean): string {
    const name = String(signOff || "").trim();
    if (!name) return "";
    const first = name.split("\n")[0].trim();
    return !english || CLOSING.test(first) ? name : `Best regards,\n${name}`;
}

export function layoutEmailReply(text: string, signOff?: string | null): string {
    let body = lines(text).replace(/\n{3,}/g, "\n\n").trim();
    if (!body) return "";
    const greeting = body.match(GREETING)?.[1] || "";
    if (greeting) body = body.slice(greeting.length).trim();

    // take the sign-off (and any closing above it) off the end, to put back in one shape
    const name = lines(signOff || "").trim();
    let signed = "";
    let closing = "";
    if (name) {
        const rows = body.split("\n");
        const last = rows[rows.length - 1];
        if (body.toLowerCase().endsWith(name.toLowerCase())) {
            signed = name;
            body = body.slice(0, -name.length).trim();
        } else if (last.toLowerCase() === name.split(/[\s,]+/)[0].toLowerCase()) {
            // it signed with the first name only: kept as written
            signed = last;
            body = rows.slice(0, -1).join("\n").trim();
        }
        const tail = body.match(/(?:^|\s)((?:best regards|best wishes|kind regards|warm regards|many thanks|thanks so much|thank you|regards|thanks|cheers|sincerely|best)[,!]?)$/i);
        // "Thank you" that ends a sentence of the reply is not a closing
        if (tail && (/[,!]$/.test(tail[1]) || body === tail[1] || body.slice(0, -tail[1].length).endsWith("\n"))) {
            closing = tail[1];
            body = body.slice(0, -tail[1].length).trim();
        }
        // left unsigned: sign it, unless their signature is already near the end in another shape
        const signedElsewhere = rows.slice(-4).join("\n").toLowerCase().includes(name.split("\n")[0].trim().toLowerCase());
        if (!signed && (greeting || closing) && !signedElsewhere) signed = name;
    }

    const parts = paragraphs(body).flatMap((p) => breakUp(p, 200));
    const end = !signed ? closing : closing ? `${closing}\n${signed}` : signOffBlock(signed, Boolean(greeting));
    return [greeting, ...parts, end].filter(Boolean).join("\n\n");
}

/** The same for a chat message: no greeting or sign-off rules, and shorter paragraphs. */
export function layoutChatReply(text: string): string {
    return paragraphs(lines(text)).flatMap((p) => breakUp(p, 160)).join("\n\n");
}

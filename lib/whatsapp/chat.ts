/**
 * What the Conversations page needs to decide and show: which box sits under a chat, and messages
 * in the words the customer read. No server or browser code, so both sides and the tests use it.
 */
import { fillVariables } from "./template-rules";

export type ComposerState =
    /** the number opted out: nothing can be sent */
    | "opted_out"
    /** more than 24 hours since their last message: Meta only allows an approved template */
    | "template"
    /** type a message */
    | "type"
    /** type a message; the AI is answering by itself, so sending it takes the chat over first */
    | "type_takes_over";

export function composerState(t: { optedOut: boolean; windowOpen: boolean; aiMode: "off" | "approval" | "auto"; held: boolean }): ComposerState {
    if (t.optedOut) return "opted_out";
    if (!t.windowOpen) return "template";
    return t.aiMode === "auto" && !t.held ? "type_takes_over" : "type";
}

/** How long a chat stays with the person after they send a message while the AI was answering. */
export const TAKE_OVER_DAYS = 1;

/** A sent template is logged as "[template name] value | value". */
const LOGGED_TEMPLATE = /^\[template ([^\]]+)\] ?([\s\S]*)$/;

export const templateName = (body: string | null | undefined): string | null => LOGGED_TEMPLATE.exec(body || "")?.[1] ?? null;

/** The message as the customer read it; `texts` maps a template's name to its wording. */
export function readableBody(body: string | null | undefined, texts: Map<string, string>): string | null {
    const m = LOGGED_TEMPLATE.exec(body || "");
    if (!m) return body ?? null;
    const [, name, rest] = m;
    const values = rest ? rest.split(" | ") : [];
    const text = texts.get(name);
    if (text) return fillVariables(text, values);
    // the wording isn't stored (deleted, or ScalePods' shared line): say which template and what was filled in
    const filled = values.filter((v) => v && v !== "-").join(", ");
    return `Template “${name.replace(/^sales_/, "").replace(/_/g, " ")}”${filled ? `: ${filled}` : ""}`;
}

import type { HeaderFormat, TemplateButton } from "./template-rules";
import { fillTemplate } from "./variables";

export type RawMetaComponent = Record<string, any>;

export type ParsedTemplateComponents = {
    headerFormat: HeaderFormat;
    headerText: string;
    body: string;
    footer: string;
    buttons: TemplateButton[];
    samples: string[];
};

const HEADER_FORMATS = new Set<HeaderFormat>(["NONE", "TEXT", "IMAGE", "VIDEO", "DOCUMENT"]);

/** Parses Meta's stored template `components` array into structured preview/editor fields. */
export function parseTemplateComponents(
    components: RawMetaComponent[] | null | undefined,
    fallback?: { body_text?: string | null; header_format?: string | null },
): ParsedTemplateComponents {
    const list = Array.isArray(components) ? components : [];
    const header = list.find((c) => String(c?.type || "").toUpperCase() === "HEADER");
    const bodyComp = list.find((c) => String(c?.type || "").toUpperCase() === "BODY");
    const footerComp = list.find((c) => String(c?.type || "").toUpperCase() === "FOOTER");
    const buttonsComp = list.find((c) => String(c?.type || "").toUpperCase() === "BUTTONS");

    const rawFmt = String(header?.format || fallback?.header_format || "NONE").toUpperCase() as HeaderFormat;
    const headerFormat: HeaderFormat = HEADER_FORMATS.has(rawFmt) ? rawFmt : "NONE";
    const headerText = headerFormat === "TEXT" ? String(header?.text || "") : "";
    const body = String(bodyComp?.text || fallback?.body_text || "");
    const footer = String(footerComp?.text || "");

    const rawButtons = Array.isArray(buttonsComp?.buttons) ? buttonsComp.buttons : [];
    const buttons: TemplateButton[] = [];
    for (const b of rawButtons) {
        const type = String(b?.type || "").toUpperCase();
        const text = String(b?.text || "");
        if (type === "QUICK_REPLY") {
            buttons.push({ type: "QUICK_REPLY", text });
        } else if (type === "URL") {
            buttons.push({ type: "URL", text, url: String(b?.url || "") });
        } else if (type === "PHONE_NUMBER") {
            buttons.push({ type: "PHONE_NUMBER", text, phone_number: String(b?.phone_number || "") });
        }
    }

    const bodyExample = bodyComp?.example?.body_text;
    const samples: string[] = Array.isArray(bodyExample?.[0])
        ? bodyExample[0].map((v: unknown) => String(v ?? ""))
        : [];

    return { headerFormat, headerText, body, footer, buttons, samples };
}

/** Replaces {{n}} placeholders in body and header text for WaPreview rendering. */
export function buildPreviewFromTemplate(
    parsed: ParsedTemplateComponents,
    values: (string | null | undefined)[],
) {
    return {
        headerFormat: parsed.headerFormat,
        headerText: parsed.headerFormat === "TEXT" ? fillTemplate(parsed.headerText, values) : "",
        body: fillTemplate(parsed.body, values),
        footer: parsed.footer,
        buttons: parsed.buttons,
    };
}

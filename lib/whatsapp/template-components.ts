import { buttonsOf, findComponent, type RawMetaComponent } from "./meta-template";
import type { HeaderFormat, TemplateButton } from "./template-rules";
import { fillTemplate } from "./variables";

export type { RawMetaComponent };

/** Every header and button a template can carry, for showing it. The editor handles a subset. */
export type PreviewHeader = HeaderFormat | "LOCATION";
export type PreviewButton = { type: "QUICK_REPLY" | "URL" | "PHONE_NUMBER" | "COPY_CODE" | "OTHER"; text: string; url?: string; phone_number?: string };

export type ParsedTemplateComponents = {
    headerFormat: HeaderFormat;
    headerText: string;
    body: string;
    footer: string;
    /** the buttons the editor can edit */
    buttons: TemplateButton[];
    samples: string[];
    /** what the message actually shows, including parts the editor can't edit */
    previewHeader: PreviewHeader;
    previewButtons: PreviewButton[];
};

function previewButton(b: RawMetaComponent): PreviewButton {
    const type = String(b?.type || "").toUpperCase();
    const text = String(b?.text || "");
    if (type === "QUICK_REPLY") return { type, text };
    if (type === "URL") return { type, text, url: String(b?.url || "") };
    if (type === "PHONE_NUMBER") return { type, text, phone_number: String(b?.phone_number || "") };
    if (type === "COPY_CODE") return { type, text: text || "Copy offer code" };
    const name = type.toLowerCase().replace(/_/g, " ");
    return { type: "OTHER", text: text || name.charAt(0).toUpperCase() + name.slice(1) };
}

const HEADER_FORMATS = new Set<HeaderFormat>(["NONE", "TEXT", "IMAGE", "VIDEO", "DOCUMENT"]);

/** Parses Meta's stored template `components` array into structured preview/editor fields. */
export function parseTemplateComponents(
    components: RawMetaComponent[] | null | undefined,
    fallback?: { body_text?: string | null; header_format?: string | null },
): ParsedTemplateComponents {
    const header = findComponent(components, "HEADER");
    const bodyComp = findComponent(components, "BODY");
    const footerComp = findComponent(components, "FOOTER");

    const rawFmt = String(header?.format || fallback?.header_format || "NONE").toUpperCase() as HeaderFormat;
    const headerFormat: HeaderFormat = HEADER_FORMATS.has(rawFmt) ? rawFmt : "NONE";
    const headerText = headerFormat === "TEXT" ? String(header?.text || "") : "";
    const body = String(bodyComp?.text || fallback?.body_text || "");
    const footer = String(footerComp?.text || "");

    const rawButtons = buttonsOf(components);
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

    const previewHeader: PreviewHeader = String(rawFmt) === "LOCATION" ? "LOCATION" : headerFormat;
    return { headerFormat, headerText, body, footer, buttons, samples, previewHeader, previewButtons: rawButtons.map(previewButton) };
}

/** Replaces {{n}} placeholders in body and header text for WaPreview rendering. */
export function buildPreviewFromTemplate(
    parsed: ParsedTemplateComponents,
    values: (string | null | undefined)[],
) {
    return {
        headerFormat: parsed.previewHeader,
        headerText: parsed.headerFormat === "TEXT" ? fillTemplate(parsed.headerText, values) : "",
        body: fillTemplate(parsed.body, values),
        footer: parsed.footer,
        buttons: parsed.previewButtons,
    };
}

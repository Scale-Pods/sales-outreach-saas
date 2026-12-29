import { buttonsOf, findComponent, placeholders, usesNamedVariables, variableNames, type RawMetaComponent } from "./meta-template";
import { fillVariables, type HeaderFormat, type TemplateButton, type TemplateKind, type VariableType } from "./template-rules";

export type { RawMetaComponent };

export type PreviewHeader = HeaderFormat;
export type PreviewButton = { type: TemplateButton["type"] | "OTHER"; text: string; url?: string; phone_number?: string };

export type ParsedTemplateComponents = {
    kind: TemplateKind;
    variableType: VariableType;
    headerFormat: HeaderFormat;
    headerText: string;
    headerSample: string;
    body: string;
    footer: string;
    /** the buttons the editor can edit */
    buttons: TemplateButton[];
    /** one per body variable, in the order of variableNames(body) */
    samples: string[];
    offerText: string;
    offerExpires: boolean;
    /** every button the message shows, including ones the editor can't edit */
    previewButtons: PreviewButton[];
};

const HEADER_FORMATS = new Set<HeaderFormat>(["NONE", "TEXT", "IMAGE", "VIDEO", "DOCUMENT", "LOCATION"]);
const upper = (v: unknown) => String(v ?? "").toUpperCase();
/** Meta returns a button's example as a list or as one string. */
const first = (v: unknown) => String((Array.isArray(v) ? v[0] : v) ?? "");

function editorButton(b: RawMetaComponent): TemplateButton | null {
    const type = upper(b?.type);
    const text = String(b?.text || "");
    if (type === "QUICK_REPLY") return { type, text };
    if (type === "VOICE_CALL") return { type, text, ...(b?.ttl_minutes ? { activeDays: Number(b.ttl_minutes) / 1440 } : {}) };
    if (type === "URL") return { type, text, url: String(b?.url || ""), ...(b?.example ? { sample: first(b.example) } : {}) };
    if (type === "PHONE_NUMBER") return { type, text, phone_number: String(b?.phone_number || "") };
    if (type === "COPY_CODE") return { type, text, example: first(b?.example) };
    if (type === "FLOW") return { type, text, flow_id: String(b?.flow_id || "") };
    return null;
}

function previewButton(b: RawMetaComponent): PreviewButton {
    const known = editorButton(b);
    if (known?.type === "COPY_CODE") return { type: "COPY_CODE", text: known.text || "Copy offer code" };
    if (known) return known;
    const name = upper(b?.type).toLowerCase().replace(/_/g, " ");
    return { type: "OTHER", text: String(b?.text || "") || name.charAt(0).toUpperCase() + name.slice(1) };
}

/** Parses Meta's stored template `components` array into structured preview/editor fields. */
export function parseTemplateComponents(
    components: RawMetaComponent[] | null | undefined,
    fallback?: { body_text?: string | null; header_format?: string | null },
): ParsedTemplateComponents {
    const header = findComponent(components, "HEADER");
    const bodyComp = findComponent(components, "BODY");
    const offer = findComponent(components, "LIMITED_TIME_OFFER")?.limited_time_offer;
    const permission = findComponent(components, "CALL_PERMISSION_REQUEST");

    const rawFmt = upper(header?.format || fallback?.header_format || "NONE") as HeaderFormat;
    const headerFormat: HeaderFormat = HEADER_FORMATS.has(rawFmt) ? rawFmt : "NONE";
    const headerText = headerFormat === "TEXT" ? String(header?.text || "") : "";
    const body = String(bodyComp?.text || fallback?.body_text || "");
    const footer = String(findComponent(components, "FOOTER")?.text || "");
    const named = usesNamedVariables({ components: components?.length ? components : [{ type: "BODY", text: body }] });

    const raw = buttonsOf(components);
    const buttons = raw.map(editorButton).filter((b): b is TemplateButton => b !== null);
    // no examples at all (a template known only by its text) means no samples, not a row of blanks
    const samples = (bodyComp?.example ? variableNames(body, named) : []).map((name, i) => {
        const v = named ? bodyComp?.example?.body_text_named_params?.find((p: any) => p?.param_name === name)?.example : bodyComp?.example?.body_text?.[0]?.[i];
        return String(v ?? "");
    });
    const headerSample = placeholders(headerText).length ? String((named ? header?.example?.header_text_named_params?.[0]?.example : header?.example?.header_text?.[0]) ?? "") : "";

    return {
        kind: offer ? "LIMITED_TIME_OFFER" : permission ? "CALL_PERMISSION" : "DEFAULT",
        variableType: named ? "NAMED" : "NUMBER",
        headerFormat,
        headerText,
        headerSample,
        body,
        footer,
        buttons,
        samples,
        offerText: String(offer?.text || ""),
        offerExpires: Boolean(offer?.has_expiration),
        previewButtons: [...raw.map(previewButton), ...(permission ? [{ type: "VOICE_CALL" as const, text: "Choose preference" }] : [])],
    };
}

export type PreviewValues = {
    headerFormat: HeaderFormat;
    headerText: string;
    body: string;
    footer: string;
    buttons: PreviewButton[];
    offer?: { text: string; expires: boolean };
};

/**
 * Fills a template for showing it. `values` are in slot order (body variables first, then a header
 * variable), the same order a send takes them in.
 */
export function buildPreviewFromTemplate(parsed: ParsedTemplateComponents, values: (string | null | undefined)[]): PreviewValues {
    const bodyCount = variableNames(parsed.body, parsed.variableType === "NAMED").length;
    const headerValue = values[bodyCount] ?? "";
    return {
        headerFormat: parsed.headerFormat,
        headerText: parsed.headerFormat === "TEXT" ? fillVariables(parsed.headerText, [headerValue || undefined]) : "",
        body: fillVariables(parsed.body, values.map((v) => v || undefined)),
        footer: parsed.footer,
        buttons: parsed.previewButtons,
        ...(parsed.kind === "LIMITED_TIME_OFFER" ? { offer: { text: parsed.offerText, expires: parsed.offerExpires } } : {}),
    };
}

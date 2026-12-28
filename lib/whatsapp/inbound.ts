/**
 * Inbound WhatsApp parsing and Meta's 24-hour customer service window.
 * Ported from the HR app (scalepods-hr-saas apps/web/src/lib/whatsapp-inbound.ts), pure functions only.
 */
const TWENTY_FOUR_HOURS_MS = 24 * 60 * 60 * 1000;
/** Replies that opt the contact out: the HR app's keywords plus Meta's marketing opt-out button text. */
const OPT_OUT_KEYWORDS = new Set(["stop", "unsubscribe", "opt out", "optout", "cancel", "stop promotions"]);

/** "STOP." and "Stop!" count too. */
export const isOptOutText = (text: string) => OPT_OUT_KEYWORDS.has(text.trim().toLowerCase().replace(/[\s.!]+$/, "").replace(/\s+/g, " "));

export interface WhatsAppWindowStatus {
  windowOpen: boolean;
  lastInboundAt: string | null;
  windowExpiresAt: string | null;
  remainingMs: number;
}

/**
 * Computes whether Meta's 24-hour customer service window is currently open
 * based on the candidate's most recent inbound WhatsApp message timestamp.
 */
export function computeWhatsAppWindow(
  lastInboundAt: string | null | undefined,
  nowMs = Date.now(),
): WhatsAppWindowStatus {
  if (!lastInboundAt) {
    return {
      windowOpen: false,
      lastInboundAt: null,
      windowExpiresAt: null,
      remainingMs: 0,
    };
  }
  const inboundMs = new Date(lastInboundAt).getTime();
  if (Number.isNaN(inboundMs)) {
    return {
      windowOpen: false,
      lastInboundAt: null,
      windowExpiresAt: null,
      remainingMs: 0,
    };
  }
  const expiresMs = inboundMs + TWENTY_FOUR_HOURS_MS;
  const remainingMs = Math.max(0, expiresMs - nowMs);
  return {
    windowOpen: remainingMs > 0,
    lastInboundAt,
    windowExpiresAt: new Date(expiresMs).toISOString(),
    remainingMs,
  };
}

export interface ParsedInboundMessage {
  wamid: string;
  fromDigits: string;
  sentAt: string;
  messageType: string;
  bodyText: string;
  replyToWamid: string | null;
  quickReplyPayload: string | null;
  mediaId: string | null;
  mediaFilename: string | null;
  mediaMimeType: string | null;
  isOptOut: boolean;
}

/**
 * Extracts normalized fields from a Meta WhatsApp Cloud API `messages[]` item.
 */
export function parseInboundWhatsAppMessage(
  msg: Record<string, unknown>,
): ParsedInboundMessage | null {
  const wamid = String(msg.id || "").trim();
  const fromDigits = String(msg.from || "").replace(/\D/g, "");
  if (!wamid || !fromDigits) return null;

  const rawTs = Number(msg.timestamp);
  const sentAt =
    Number.isFinite(rawTs) && rawTs > 0
      ? new Date(rawTs * 1000).toISOString()
      : new Date().toISOString();

  const contextObj =
    msg.context && typeof msg.context === "object"
      ? (msg.context as Record<string, unknown>)
      : null;
  const replyToWamid = contextObj?.id ? String(contextObj.id) : null;

  const rawType = String(msg.type || "text").toLowerCase();
  let messageType = rawType;
  let bodyText = "";
  let quickReplyPayload: string | null = null;
  let mediaId: string | null = null;
  let mediaFilename: string | null = null;
  let mediaMimeType: string | null = null;

  if (rawType === "text") {
    const textObj = msg.text as Record<string, unknown> | undefined;
    bodyText = String(textObj?.body || "").trim();
  } else if (rawType === "button") {
    const btnObj = msg.button as Record<string, unknown> | undefined;
    bodyText = String(btnObj?.text || btnObj?.payload || "Button reply").trim();
    quickReplyPayload = btnObj?.payload ? String(btnObj.payload) : bodyText;
  } else if (rawType === "interactive") {
    const inter = msg.interactive as Record<string, unknown> | undefined;
    const interType = String(inter?.type || "");
    if (interType === "button_reply") {
      const br = inter?.button_reply as Record<string, unknown> | undefined;
      bodyText = String(br?.title || br?.id || "Button reply").trim();
      quickReplyPayload = br?.id ? String(br.id) : bodyText;
    } else if (interType === "list_reply") {
      const lr = inter?.list_reply as Record<string, unknown> | undefined;
      bodyText = String(lr?.title || lr?.id || "List selection").trim();
      quickReplyPayload = lr?.id ? String(lr.id) : bodyText;
    } else if (interType === "nfm_reply") {
      const nfm = inter?.nfm_reply as Record<string, unknown> | undefined;
      bodyText = String(nfm?.body || "Completed WhatsApp Flow").trim();
      quickReplyPayload = nfm?.response_json ? String(nfm.response_json) : null;
      messageType = "flow_reply";
    } else {
      bodyText = "Interactive reply";
    }
  } else if (
    rawType === "document" ||
    rawType === "image" ||
    rawType === "audio" ||
    rawType === "video" ||
    rawType === "sticker"
  ) {
    const mediaObj = msg[rawType] as Record<string, unknown> | undefined;
    mediaId = mediaObj?.id ? String(mediaObj.id) : null;
    mediaFilename = mediaObj?.filename ? String(mediaObj.filename) : null;
    mediaMimeType = mediaObj?.mime_type ? String(mediaObj.mime_type) : null;
    const caption = mediaObj?.caption ? String(mediaObj.caption).trim() : "";
    bodyText =
      caption ||
      (mediaFilename ? `Sent ${rawType}: ${mediaFilename}` : `Sent ${rawType} attachment`);
  } else if (rawType === "location") {
    const loc = msg.location as Record<string, unknown> | undefined;
    const place = [loc?.name, loc?.address].filter(Boolean).join(", ");
    bodyText = `Shared a location${place ? `: ${place}` : ""}${loc?.latitude != null && loc?.longitude != null ? ` (${loc.latitude}, ${loc.longitude})` : ""}`;
  } else if (rawType === "contacts") {
    const list = Array.isArray(msg.contacts) ? (msg.contacts as Record<string, any>[]) : [];
    const cards = list.map((c) => [c?.name?.formatted_name, c?.phones?.[0]?.phone].filter(Boolean).join(" ")).filter(Boolean);
    bodyText = `Shared a contact${cards.length ? `: ${cards.join("; ")}` : ""}`;
  } else if (rawType === "reaction") {
    const reaction = msg.reaction as Record<string, unknown> | undefined;
    bodyText = reaction?.emoji ? `Reacted ${reaction.emoji}` : "Removed a reaction";
  } else {
    bodyText = `[${rawType} message]`;
  }

  const isOptOut = isOptOutText(bodyText);

  return {
    wamid,
    fromDigits,
    sentAt,
    messageType,
    bodyText,
    replyToWamid,
    quickReplyPayload,
    mediaId,
    mediaFilename,
    mediaMimeType,
    isOptOut,
  };
}


/**
 * Files in chats: what WhatsApp takes and how big (Meta, "Media"). No server code, so the browser can
 * say no before uploading.
 */
export const CHAT_BUCKET = "whatsapp-chat-media";

export type MediaKind = "image" | "video" | "audio" | "document";

/** A file a person attached, once it is in private storage. */
export type ChatMedia = { kind: MediaKind; path: string; mime: string; filename?: string | null; caption?: string | null };

const MB = 1024 * 1024;
type Rule = { kind: MediaKind; ext: string; max: number };
export const MEDIA_TYPES: Record<string, Rule> = {
    "image/jpeg": { kind: "image", ext: "jpg", max: 5 * MB },
    "image/png": { kind: "image", ext: "png", max: 5 * MB },
    "video/mp4": { kind: "video", ext: "mp4", max: 16 * MB },
    "video/3gpp": { kind: "video", ext: "3gp", max: 16 * MB },
    "audio/aac": { kind: "audio", ext: "aac", max: 16 * MB },
    "audio/amr": { kind: "audio", ext: "amr", max: 16 * MB },
    "audio/mpeg": { kind: "audio", ext: "mp3", max: 16 * MB },
    "audio/mp4": { kind: "audio", ext: "m4a", max: 16 * MB },
    "audio/ogg": { kind: "audio", ext: "ogg", max: 16 * MB },
    "application/pdf": { kind: "document", ext: "pdf", max: 50 * MB },
    "text/plain": { kind: "document", ext: "txt", max: 50 * MB },
    "application/msword": { kind: "document", ext: "doc", max: 50 * MB },
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document": { kind: "document", ext: "docx", max: 50 * MB },
    "application/vnd.ms-excel": { kind: "document", ext: "xls", max: 50 * MB },
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": { kind: "document", ext: "xlsx", max: 50 * MB },
    "application/vnd.ms-powerpoint": { kind: "document", ext: "ppt", max: 50 * MB },
    "application/vnd.openxmlformats-officedocument.presentationml.presentation": { kind: "document", ext: "pptx", max: 50 * MB },
};

export const ATTACH_ACCEPT = Object.keys(MEDIA_TYPES).join(",");

/** What is wrong with a file before it is uploaded, or null when WhatsApp takes it. */
export function mediaProblem(mime: string, size: number): string | null {
    const rule = MEDIA_TYPES[mime];
    if (!rule) return "WhatsApp doesn't take this kind of file. Send a photo (JPG or PNG), an MP4 video, audio, or a PDF or Office document.";
    if (!size) return "That file is empty.";
    if (size > rule.max) return `That file is too big. The limit for ${rule.kind === "image" ? "photos" : rule.kind === "audio" ? "audio" : `${rule.kind}s`} is ${rule.max / MB} MB.`;
    return null;
}

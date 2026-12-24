"use client";

import { Copy, ExternalLink, FileText, ImageIcon, List, MapPin, Phone, Play, Reply, SquareMousePointer } from "lucide-react";
import { previewHtml } from "@/lib/whatsapp/template-rules";
import type { PreviewButton, PreviewHeader } from "@/lib/whatsapp/template-components";

/**
 * A template as the customer sees it in WhatsApp: the chat wallpaper, a received-message bubble with
 * its tail, the header (text, image, video or document), the body with WhatsApp formatting, the grey
 * footer, the time, and the buttons as rows under the message. Like WhatsApp, more than three buttons
 * show as the first two plus "See all options". Colours follow WhatsApp's own light and dark themes,
 * not the app's, so the preview reads the same as the phone.
 */
export type WaPreviewProps = {
    headerFormat: PreviewHeader;
    headerText?: string;
    mediaUrl?: string | null;
    mediaName?: string | null;
    body: string;
    footer?: string;
    buttons: PreviewButton[];
    /** shown when the body is empty */
    placeholder?: string;
    compact?: boolean;
};

const ICON = { QUICK_REPLY: Reply, URL: ExternalLink, PHONE_NUMBER: Phone, COPY_CODE: Copy, OTHER: SquareMousePointer } as const;

export function WaPreview({ headerFormat, headerText, mediaUrl, mediaName, body, footer, buttons, placeholder = "Your message shows here.", compact }: WaPreviewProps) {
    const shown = buttons.length > 3 ? buttons.slice(0, 2) : buttons;
    const time = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    return (
        <div className={`rounded-2xl bg-[#efeae2] dark:bg-[#0b141a] ${compact ? "p-2.5" : "p-4"}`}>
            <div className="relative max-w-[340px] pl-2">
                {/* bubble tail */}
                <svg viewBox="0 0 8 13" width="8" height="13" className="absolute left-0 top-0 fill-white dark:fill-[#202c33]" aria-hidden>
                    <path d="M8 0H1.5C.2 0-.4 1.6.6 2.4L8 9V0Z" />
                </svg>
                <div className="overflow-hidden rounded-lg rounded-tl-none bg-white text-[#111b21] shadow-[0_1px_0.5px_rgba(11,20,26,0.13)] dark:bg-[#202c33] dark:text-[#e9edef]">
                    {headerFormat === "IMAGE" && (
                        <div className="p-1 pb-0">
                            {mediaUrl ? (
                                <img src={mediaUrl} alt="" loading="lazy" decoding="async" className="max-h-48 w-full rounded-md object-cover" />
                            ) : (
                                <div className="flex h-32 items-center justify-center rounded-md bg-[#d1d7db] text-[#8696a0] dark:bg-[#111b21]">
                                    <ImageIcon size={30} />
                                </div>
                            )}
                        </div>
                    )}
                    {headerFormat === "VIDEO" && (
                        <div className="p-1 pb-0">
                            <div className="relative flex h-32 items-center justify-center overflow-hidden rounded-md bg-[#111b21]">
                                {mediaUrl && <video src={mediaUrl} className="absolute inset-0 h-full w-full object-cover opacity-80" muted />}
                                <span className="relative flex h-11 w-11 items-center justify-center rounded-full bg-black/50 text-white">
                                    <Play size={20} fill="currentColor" />
                                </span>
                            </div>
                        </div>
                    )}
                    {headerFormat === "LOCATION" && (
                        <div className="p-1 pb-0">
                            <div className="flex h-32 flex-col items-center justify-center gap-1 rounded-md bg-[#d1d7db] text-[#667781] dark:bg-[#111b21] dark:text-[#8696a0]">
                                <MapPin size={28} />
                                <span className="text-[11px]">Location</span>
                            </div>
                        </div>
                    )}
                    {headerFormat === "DOCUMENT" && (
                        <div className="p-1 pb-0">
                            <div className="flex items-center gap-2.5 rounded-md bg-[#f5f6f6] px-3 py-2.5 dark:bg-[#1d282f]">
                                <span className="flex h-8 w-7 items-center justify-center rounded bg-[#e54d4d] text-[8px] font-bold text-white">PDF</span>
                                <span className="min-w-0 truncate text-[13px]">{mediaName || "document.pdf"}</span>
                                <FileText size={14} className="ml-auto shrink-0 text-[#8696a0]" />
                            </div>
                        </div>
                    )}
                    <div className="px-2.5 pb-1.5 pt-1.5">
                        {headerFormat === "TEXT" && headerText?.trim() && <p className="mb-1 break-words text-[14px] font-bold leading-snug">{headerText}</p>}
                        {body.trim() ? (
                            <p className="break-words text-[14.2px] leading-[19px]" dangerouslySetInnerHTML={{ __html: previewHtml(body) }} />
                        ) : (
                            <p className="text-[14px] text-[#667781] dark:text-[#8696a0]">{placeholder}</p>
                        )}
                        {footer?.trim() && <p className="mt-1 break-words text-[13px] leading-[17px] text-[#667781] dark:text-[#8696a0]">{footer}</p>}
                        <p className="-mb-0.5 mt-0.5 text-right text-[11px] text-[#667781] dark:text-[#8696a0]">{time}</p>
                    </div>
                    {shown.map((b, i) => {
                        const Icon = ICON[b.type];
                        return (
                            <div key={i} className="flex items-center justify-center gap-1.5 border-t border-[#e9edef] px-3 py-2.5 text-[14px] font-medium text-[#027eb5] dark:border-[#2a3942] dark:text-[#53bdeb]">
                                <Icon size={15} />
                                <span className="truncate">{b.text || "Button"}</span>
                            </div>
                        );
                    })}
                    {buttons.length > 3 && (
                        <div className="flex items-center justify-center gap-1.5 border-t border-[#e9edef] px-3 py-2.5 text-[14px] font-medium text-[#027eb5] dark:border-[#2a3942] dark:text-[#53bdeb]">
                            <List size={15} /> See all options
                        </div>
                    )}
                </div>
            </div>
        </div>
    );
}

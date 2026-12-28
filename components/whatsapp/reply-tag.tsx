"use client";

import { useState } from "react";
import { Bot, CalendarCheck, CircleHelp, MailMinus, MessageCircle, Plane, ShieldAlert, ThumbsDown, ThumbsUp, UserX, type LucideIcon } from "lucide-react";
import { Select, cx, toast } from "@/components/saas/ui";
import { PICKABLE_TAGS, TAG_LABEL, type ChatTag, type ReplyTag } from "@/lib/whatsapp/reply-tags";

/** The reply tag on a chat: a small badge in the list, and a menu on the open chat to correct it. */

export type OpenChatTag = ChatTag & { ready: boolean };

// the email Unibox's colours and icons for the same names; `ink` is the menu's, whose own input style needs overriding
const STYLE: Record<ReplyTag, { tone: string; ink: string; icon: LucideIcon }> = {
    interested: { tone: "text-success bg-success/10", ink: "!text-success", icon: ThumbsUp },
    meeting_booked: { tone: "text-brand bg-brand/10", ink: "!text-brand", icon: CalendarCheck },
    question: { tone: "text-brand bg-brand/10", ink: "!text-brand", icon: CircleHelp },
    objection: { tone: "text-warning bg-warning/10", ink: "!text-warning", icon: ShieldAlert },
    not_interested: { tone: "text-danger bg-danger/10", ink: "!text-danger", icon: ThumbsDown },
    wrong_person: { tone: "text-warning bg-warning/10", ink: "!text-warning", icon: UserX },
    unsubscribe: { tone: "text-danger bg-danger/10", ink: "!text-danger", icon: MailMinus },
    out_of_office: { tone: "text-brand bg-brand/10", ink: "!text-brand", icon: Plane },
    automated: { tone: "text-fg-2 bg-tint/[0.08]", ink: "!text-fg-2", icon: Bot },
    other: { tone: "text-fg-2 bg-tint/[0.08]", ink: "!text-fg-2", icon: MessageCircle },
};

export function ReplyTagBadge({ tag, by, className }: { tag: ReplyTag; by?: ChatTag["by"]; className?: string }) {
    const { tone, icon: Icon } = STYLE[tag];
    return (
        <span className={cx("inline-flex shrink-0 items-center gap-1 rounded-full px-1.5 py-px text-[10.5px] font-medium", tone, className)} title={by === "team" ? "Tag set by your team" : by === "opt_out" ? "They asked to stop" : "Tag from their replies"}>
            <Icon size={10} aria-hidden /> {TAG_LABEL[tag]}
        </span>
    );
}

const CRM_WORDS: Record<string, string> = { lead: "Lead", interested: "Interested", meeting_booked: "Meeting Booked", not_interested: "Not Interested", wrong_person: "Wrong Person", unsubscribe: "Unsubscribe" };

export function ReplyTagPicker({ contact, value, onChanged }: { contact: string; value: OpenChatTag; onChanged: () => void }) {
    const [busy, setBusy] = useState(false);
    const { tag, by, ready } = value;
    // an opt-out is theirs, and without the database fields a correction has nowhere to go
    if (by === "opt_out" || !ready)
        return (
            <>
                {tag && <ReplyTagBadge tag={tag} by={by} className="!text-[11.5px]" />}
                {!ready && <span title="Run 20270122_whatsapp_reply_tags.sql in Supabase to change tags">Changing tags needs a database update</span>}
            </>
        );

    const save = async (picked: string) => {
        if (busy || picked === (tag ?? "")) return;
        setBusy(true);
        try {
            const res = await fetch("/api/whatsapp/inbox", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "tag", contact, tag: picked === "auto" ? null : picked }) });
            const j = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(j?.error || `HTTP ${res.status}`);
            toast(picked === "auto" ? "Tag follows their replies again" : "Tag saved", {
                description: j.crm_failed ? "The CRM status couldn't be updated." : j.crm_status ? `CRM status is now ${CRM_WORDS[j.crm_status] ?? j.crm_status}.` : j.in_crm ? "CRM status left as it was." : "They aren't in a campaign, so there's no CRM status to change.",
                tone: j.crm_failed ? "warning" : "success",
            });
            onChanged();
        } catch (e: any) {
            toast("Couldn't change the tag", { description: e.message, tone: "error" });
        } finally {
            setBusy(false);
        }
    };

    const options = [
        ...(tag ? [] : [{ value: "", label: "No tag" }]),
        // only their own words can make it "Unsubscribe", so it's listed only while it is that
        ...(tag === "unsubscribe" ? [{ value: tag, label: TAG_LABEL[tag] }] : []),
        ...PICKABLE_TAGS.map((t) => ({ value: t, label: TAG_LABEL[t] })),
        ...(by === "team" ? [{ value: "auto", label: "Back to automatic", hint: "Follow their replies again" }] : []),
    ];
    return (
        <div className="w-[170px] max-w-full">
            <Select aria-label="Reply tag" disabled={busy} className={cx("!min-h-[30px] !py-1 !text-[12px] font-medium", tag && STYLE[tag].ink)} value={tag ?? ""} onChange={(e) => save(e.target.value)} options={options} />
        </div>
    );
}

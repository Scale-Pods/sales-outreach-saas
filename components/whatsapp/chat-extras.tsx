"use client";

import { useRef, useState } from "react";
import { BookmarkPlus, FileText, Paperclip, StickyNote, Tag, Trash2, X } from "lucide-react";
import { Button, Field, Input, Modal, Select, Textarea, cx, toast } from "@/components/saas/ui";
import { OPT_IN_SOURCES, type OptInSource } from "@/lib/whatsapp/opt-in-sources";
import { ATTACH_ACCEPT, mediaProblem } from "@/lib/whatsapp/media-rules";
import { ReplyTagPicker, type OpenChatTag } from "@/components/whatsapp/reply-tag";

/** The team tools around a WhatsApp chat: files, notes, labels, who has it, saved replies and consent. */

export type Inbox = { ready: boolean; me: string | null; members: { id: string; email: string; name: string }[]; saved: { id: string; title: string; body: string }[]; labels: string[] };
export type ChatFile = { kind: "image" | "video" | "audio" | "document"; url: string; name: string | null };
export type ChatNote = { id: string; body: string; author_email: string | null; created_at: string };
export type OptInInfo = { source: string; note: string | null; recorded_by_email: string | null; opted_in_at: string };

async function send(url: string, body: unknown, method = "POST") {
    const res = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(json?.error || `HTTP ${res.status}`);
    return json;
}
export const inboxAction = (body: Record<string, unknown>) => send("/api/whatsapp/inbox", body);
const fail = (title: string) => (e: any) => toast(title, { description: e?.message, tone: "error" });

export function FileView({ file }: { file: ChatFile }) {
    const [broken, setBroken] = useState(false);
    if (broken || file.kind === "document")
        return (
            <a href={file.url} target="_blank" rel="noreferrer" className="my-0.5 flex items-center gap-2 rounded-md bg-tint/[0.06] px-2.5 py-2 text-[12.5px] text-fg hover:underline">
                <FileText size={15} className="shrink-0 text-fg-3" />
                <span className="min-w-0 break-all">{file.name || (file.kind === "document" ? "Open the document" : `Open the ${file.kind}`)}</span>
            </a>
        );
    if (file.kind === "image")
        return (
            <a href={file.url} target="_blank" rel="noreferrer" className="my-0.5 block">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={file.url} alt={file.name || "Photo"} loading="lazy" onError={() => setBroken(true)} className="max-h-64 min-h-16 w-auto max-w-full rounded-md" />
            </a>
        );
    if (file.kind === "video") return <video src={file.url} controls preload="metadata" onError={() => setBroken(true)} className="my-0.5 max-h-64 w-full max-w-[320px] rounded-md" />;
    return <audio src={file.url} controls preload="metadata" onError={() => setBroken(true)} className="my-0.5 h-10 w-[260px] max-w-full" />;
}

export function NoteBubble({ note, onDeleted }: { note: ChatNote; onDeleted: () => void }) {
    return (
        <div className="group my-2 flex justify-center">
            <div className="max-w-[85%] rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-1.5 text-[12.5px] text-fg">
                <p className="mb-0.5 flex items-center gap-1.5 text-[11px] text-fg-3">
                    <StickyNote size={11} /> Team note{note.author_email ? ` by ${note.author_email.split("@")[0]}` : ""} · only your team sees this
                    <button type="button" className="ml-auto rounded p-0.5 opacity-60 hover:opacity-100" aria-label="Delete note" onClick={() => inboxAction({ action: "delete_note", id: note.id }).then(onDeleted, fail("Couldn't delete the note"))}>
                        <Trash2 size={11} />
                    </button>
                </p>
                <span className="whitespace-pre-wrap break-words [overflow-wrap:anywhere]">{note.body}</span>
            </div>
        </div>
    );
}

/** The row under a chat's name: its reply tag, who has it, its labels, and whether they agreed to messages. */
export function ChatBar({
    contact,
    inbox,
    replyTag,
    assignedTo,
    labels,
    optIn,
    clickedAt,
    onChanged,
}: {
    contact: string;
    inbox: Inbox;
    /** null: nothing to tag (they haven't written) */
    replyTag: OpenChatTag | null;
    assignedTo: string | null;
    labels: string[];
    optIn: OptInInfo | false | null;
    clickedAt: string | null;
    onChanged: () => void;
}) {
    const [dialog, setDialog] = useState<"labels" | "consent" | null>(null);
    if (!inbox.ready && optIn === null && !clickedAt && !replyTag?.tag) return null;
    return (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 border-b px-4 py-2 text-[12px] text-fg-3" style={{ borderColor: "var(--line)" }}>
            {replyTag && <ReplyTagPicker contact={contact} value={replyTag} onChanged={onChanged} />}
            {inbox.ready && (
                <>
                    <div className="w-[190px] max-w-full">
                        <Select
                            aria-label="Who handles this chat"
                            className="!min-h-[30px] !py-1 !text-[12px]"
                            value={assignedTo ?? ""}
                            onChange={(e) => inboxAction({ action: "assign", contact, user_id: e.target.value || null }).then(onChanged, fail("Couldn't assign the chat"))}
                            options={[{ value: "", label: "Not assigned" }, ...inbox.members.map((m) => ({ value: m.id, label: m.id === inbox.me ? `${m.name} (you)` : m.name }))]}
                        />
                    </div>
                    {labels.map((l) => (
                        <span key={l} className="rounded-full bg-tint/[0.08] px-2 py-0.5 text-[11.5px] text-fg-2">
                            {l}
                        </span>
                    ))}
                    <button type="button" className="inline-flex items-center gap-1 hover:text-fg" onClick={() => setDialog("labels")}>
                        <Tag size={12} /> {labels.length ? "Edit labels" : "Add a label"}
                    </button>
                </>
            )}
            {clickedAt && <span>Opened your link</span>}
            {optIn !== null && (
                <span className="ml-auto">
                    {optIn ? (
                        <span title={[optIn.note, optIn.recorded_by_email].filter(Boolean).join(" · ") || undefined}>
                            Agreed to messages: {(OPT_IN_SOURCES[optIn.source as OptInSource] ?? optIn.source).toLowerCase()}
                        </span>
                    ) : (
                        <button type="button" className="underline hover:text-fg" onClick={() => setDialog("consent")}>
                            No record they agreed to messages. Add it
                        </button>
                    )}
                </span>
            )}
            {dialog === "labels" && <LabelsDialog contact={contact} labels={labels} known={inbox.labels} onClose={() => setDialog(null)} onDone={() => (setDialog(null), onChanged())} />}
            {dialog === "consent" && <ConsentDialog contact={contact} onClose={() => setDialog(null)} onDone={() => (setDialog(null), onChanged())} />}
        </div>
    );
}

function LabelsDialog({ contact, labels, known, onClose, onDone }: { contact: string; labels: string[]; known: string[]; onClose: () => void; onDone: () => void }) {
    const [mine, setMine] = useState(labels);
    const [typed, setTyped] = useState("");
    const [busy, setBusy] = useState(false);
    const add = (l: string) => {
        const clean = l.trim().slice(0, 30);
        if (clean && !mine.includes(clean) && mine.length < 8) setMine([...mine, clean]);
        setTyped("");
    };
    const save = () => {
        setBusy(true);
        const all = typed.trim() && !mine.includes(typed.trim()) ? [...mine, typed.trim().slice(0, 30)] : mine;
        inboxAction({ action: "labels", contact, labels: all.slice(0, 8) }).then(onDone, (e) => (setBusy(false), fail("Couldn't save the labels")(e)));
    };
    return (
        <Modal open onClose={onClose} width={420} title="Labels" description="For your team, like Hot lead or Send quote. You can filter chats by them." footer={<Button size="sm" variant="primary" loading={busy} onClick={save}>Save labels</Button>}>
            <div className="space-y-3">
                <div className="flex flex-wrap gap-1.5">
                    {mine.map((l) => (
                        <button key={l} type="button" onClick={() => setMine(mine.filter((x) => x !== l))} className="inline-flex items-center gap-1 rounded-full bg-tint/[0.1] px-2.5 py-1 text-[12px] text-fg" aria-label={`Remove ${l}`}>
                            {l} <X size={11} />
                        </button>
                    ))}
                </div>
                <Input value={typed} maxLength={30} placeholder="Type a label and press Enter" aria-label="New label" onChange={(e) => setTyped(e.target.value)} onKeyDown={(e) => e.key === "Enter" && (e.preventDefault(), add(typed))} />
                {known.filter((l) => !mine.includes(l)).length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                        {known
                            .filter((l) => !mine.includes(l))
                            .map((l) => (
                                <button key={l} type="button" onClick={() => add(l)} className="rounded-full border px-2.5 py-1 text-[12px] text-fg-2 hover:text-fg" style={{ borderColor: "var(--line)" }}>
                                    + {l}
                                </button>
                            ))}
                    </div>
                )}
            </div>
        </Modal>
    );
}

export function ConsentFields({ source, note, onSource, onNote }: { source: string; note: string; onSource: (v: string) => void; onNote: (v: string) => void }) {
    return (
        <div className="space-y-3">
            <Field label="How did they agree to get WhatsApp messages from you?">
                <Select value={source} onChange={(e) => onSource(e.target.value)} options={[{ value: "", label: "Choose one" }, ...Object.entries(OPT_IN_SOURCES).map(([value, label]) => ({ value, label }))]} aria-label="How they agreed" />
            </Field>
            <Field label="Note (optional)">
                <Input value={note} maxLength={300} placeholder="For example: website enquiry form, November" onChange={(e) => onNote(e.target.value)} />
            </Field>
        </div>
    );
}

function ConsentDialog({ contact, onClose, onDone }: { contact: string; onClose: () => void; onDone: () => void }) {
    const [source, setSource] = useState("");
    const [note, setNote] = useState("");
    const [busy, setBusy] = useState(false);
    return (
        <Modal
            open
            onClose={onClose}
            width={460}
            title="Record that they agreed"
            description="WhatsApp asks you to have their permission before you message them first. Record only what really happened."
            footer={
                <Button
                    size="sm"
                    variant="primary"
                    loading={busy}
                    disabled={!source}
                    onClick={() => {
                        setBusy(true);
                        send("/api/whatsapp/opt-ins", { contact, source, note: note.trim() || undefined }).then(onDone, (e) => (setBusy(false), fail("Couldn't save it")(e)));
                    }}
                >
                    Save record
                </Button>
            }
        >
            <ConsentFields source={source} note={note} onSource={setSource} onNote={setNote} />
        </Modal>
    );
}

/** Picks a file, uploads it to private storage and hands back what to send. */
export function AttachButton({ disabled, onReady }: { disabled?: boolean; onReady: (file: { path: string; mime: string; filename: string; kind: string }) => void }) {
    const input = useRef<HTMLInputElement>(null);
    const [busy, setBusy] = useState(false);
    const pick = async (file: File | undefined) => {
        if (!file) return;
        const problem = mediaProblem(file.type, file.size);
        if (problem) return toast("Can't send that file", { description: problem, tone: "error" });
        setBusy(true);
        try {
            const { path, uploadUrl, kind } = await send("/api/whatsapp/media", { type: file.type, size: file.size });
            const put = await fetch(uploadUrl, { method: "PUT", headers: { "Content-Type": file.type, "x-upsert": "true" }, body: file });
            if (!put.ok) throw new Error(`The upload stopped (HTTP ${put.status}). Try again.`);
            onReady({ path, mime: file.type, filename: file.name.slice(0, 200), kind });
        } catch (e) {
            fail("Couldn't attach the file")(e);
        } finally {
            setBusy(false);
            if (input.current) input.current.value = "";
        }
    };
    return (
        <>
            <input ref={input} type="file" accept={ATTACH_ACCEPT} hidden onChange={(e) => pick(e.target.files?.[0])} />
            <Button variant="ghost" icon={Paperclip} loading={busy} disabled={disabled || busy} onClick={() => input.current?.click()} title="Send a photo, video, audio or document" aria-label="Attach a file" />
        </>
    );
}

/** Messages the team types often: pick one to put it in the box, or add the one in the box. */
export function SavedReplies({ saved, current, firstName, onPick, onChanged }: { saved: Inbox["saved"]; current: string; firstName: string; onPick: (text: string) => void; onChanged: () => void }) {
    const [open, setOpen] = useState(false);
    const [title, setTitle] = useState("");
    const [body, setBody] = useState("");
    const [busy, setBusy] = useState(false);
    // "{{first_name}}" in a saved reply takes this person's name
    const filled = (text: string) => (firstName ? text.replace(/\{\{\s*first_name\s*\}\}/g, firstName) : text.replace(/\s*\{\{\s*first_name\s*\}\}/g, ""));
    return (
        <>
            <Button
                variant="ghost"
                icon={BookmarkPlus}
                title="Saved replies"
                aria-label="Saved replies"
                onClick={() => {
                    setBody(current);
                    setOpen(true);
                }}
            />
            {open && (
                <Modal open onClose={() => setOpen(false)} width={520} title="Saved replies" description="Messages your team sends often.">
                    <div className="space-y-4">
                        {saved.length > 0 && (
                            <div className="space-y-1.5">
                                {saved.map((r) => (
                                    <div key={r.id} className="glass-inset flex items-start gap-2 rounded-xl p-2.5">
                                        <button
                                            type="button"
                                            className="min-w-0 flex-1 text-left"
                                            onClick={() => {
                                                onPick(filled(r.body));
                                                setOpen(false);
                                            }}
                                        >
                                            <span className="block text-[13px] font-medium text-fg">{r.title}</span>
                                            <span className={cx("block whitespace-pre-wrap break-words text-[12px] text-fg-3 line-clamp-2")}>{r.body}</span>
                                        </button>
                                        <button type="button" className="rounded p-1 text-fg-3 hover:text-danger" aria-label={`Delete ${r.title}`} onClick={() => inboxAction({ action: "delete_reply", id: r.id }).then(onChanged, fail("Couldn't delete it"))}>
                                            <Trash2 size={13} />
                                        </button>
                                    </div>
                                ))}
                            </div>
                        )}
                        <div className="space-y-2 border-t pt-3" style={{ borderColor: "var(--line)" }}>
                            <p className="text-[12.5px] font-semibold text-fg">Save a new one</p>
                            <Input value={title} maxLength={60} placeholder="Short name, like Pricing" aria-label="Saved reply name" onChange={(e) => setTitle(e.target.value)} />
                            <Textarea rows={3} value={body} maxLength={4096} placeholder="The message. {{first_name}} becomes their first name." aria-label="Saved reply text" onChange={(e) => setBody(e.target.value)} />
                            <div className="flex justify-end">
                                <Button
                                    size="sm"
                                    variant="primary"
                                    loading={busy}
                                    disabled={!title.trim() || !body.trim()}
                                    onClick={() => {
                                        setBusy(true);
                                        inboxAction({ action: "save_reply", title: title.trim(), body: body.trim() })
                                            .then(() => {
                                                setTitle("");
                                                setBody("");
                                                onChanged();
                                            }, fail("Couldn't save it"))
                                            .finally(() => setBusy(false));
                                    }}
                                >
                                    Save
                                </Button>
                            </div>
                        </div>
                    </div>
                </Modal>
            )}
        </>
    );
}

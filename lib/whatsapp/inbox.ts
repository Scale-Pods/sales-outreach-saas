/**
 * The team inbox: who a chat belongs to, its labels, notes only the team sees, and saved replies.
 * Before 20270110_whatsapp_optin_inbox_clicks.sql runs there are no tables: `inboxReady` says so.
 */
import { db, eq } from "@/lib/supabase/admin";
import { resolveWorkspaceUsers } from "@/lib/email/workspace-users";

export type ChatMeta = { contact: string; assigned_to: string | null; assigned_email: string | null; labels: string[] };
export type Note = { id: string; body: string; author_email: string | null; created_at: string };
export type SavedReply = { id: string; title: string; body: string };
export type Member = { id: string; email: string; name: string };

export const MAX_LABELS = 8;
export const cleanLabels = (labels: string[]) => [...new Set(labels.map((l) => l.replace(/\s+/g, " ").trim().slice(0, 30)).filter(Boolean))].slice(0, MAX_LABELS);

export async function teamMembers(workspaceId: string): Promise<Member[]> {
    const rows = await db.get<{ user_id: string }[]>(`workspace_members?workspace_id=${eq(workspaceId)}&select=user_id`);
    const users = await resolveWorkspaceUsers(rows.map((r) => r.user_id)).catch(() => new Map<string, { email: string; full_name: string }>());
    return rows.map((r) => ({ id: r.user_id, email: users.get(r.user_id)?.email ?? "", name: users.get(r.user_id)?.full_name || users.get(r.user_id)?.email || "Teammate" }));
}

export async function inboxReady(): Promise<boolean> {
    return db.get("whatsapp_chats?select=contact&limit=1").then(
        () => true,
        () => false,
    );
}

/** Who has which chat, by number. Empty before the tables exist. */
export async function chatMetas(workspaceId: string, contacts: string[]): Promise<Map<string, ChatMeta>> {
    const out = new Map<string, ChatMeta>();
    const list = [...new Set(contacts.filter(Boolean))];
    for (let i = 0; i < list.length; i += 200) {
        const rows = await db
            .get<ChatMeta[]>(`whatsapp_chats?workspace_id=${eq(workspaceId)}&contact=in.(${list.slice(i, i + 200).map((c) => `"${encodeURIComponent(c)}"`).join(",")})&select=contact,assigned_to,assigned_email,labels`)
            .catch(() => [] as ChatMeta[]);
        for (const r of rows) out.set(r.contact, { ...r, labels: r.labels ?? [] });
    }
    return out;
}

export async function saveChatMeta(workspaceId: string, contact: string, patch: Partial<Omit<ChatMeta, "contact">>) {
    await db.insert("whatsapp_chats", { workspace_id: workspaceId, contact, ...patch, updated_at: new Date().toISOString() }, { upsert: "workspace_id,contact" });
}

export const notesFor = (workspaceId: string, contact: string) =>
    db.get<Note[]>(`whatsapp_notes?workspace_id=${eq(workspaceId)}&contact=${eq(contact)}&select=id,body,author_email,created_at&order=created_at.asc&limit=200`).catch(() => [] as Note[]);

export const savedReplies = (workspaceId: string) =>
    db.get<SavedReply[]>(`whatsapp_saved_replies?workspace_id=${eq(workspaceId)}&select=id,title,body&order=title.asc&limit=200`).catch(() => [] as SavedReply[]);

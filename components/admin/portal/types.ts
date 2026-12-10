export type WsRow = {
    id: string;
    name: string;
    plan: string;
    created_at: string;
    owner_email: string | null;
    members: number;
    campaigns: number;
    leads: number;
    agents: number;
    calls: number;
    calls_24h: number;
    inboxes: number;
    open_tickets: number;
    credentials: string[];
    voice: { enabled: boolean; paused: boolean; max_concurrent: number; concurrency_unlocked: boolean; daily_cap: number; timezone: string } | null;
    live: { active_calls: number; due_now: number } | null;
    is_mine: boolean;
};
export type UserRow = { id: string; email: string; name: string | null; created_at: string; last_sign_in_at: string | null; workspaces: { workspace_id: string; role: string; name: string }[] };
export type Problem = { kind: string; workspace_id: string; workspace: string; ref: string; detail: string; at: string };
export type Overview = {
    me: { email: string; homeWorkspaceId: string | null; viewingAs: string | null };
    totals: Record<string, number>;
    workspaces: WsRow[];
    users: UserRow[];
    problems: Problem[];
};

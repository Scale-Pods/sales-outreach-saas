/**
 * "Remind me" on a Unibox conversation: it comes back to you on the day you pick unless they reply
 * first. Stored on unibox_thread_states (migration 082).
 */
export type ReminderRow = {
  thread_key: string;
  remind_at: string;
  remind_note: string | null;
  remind_set_at: string | null;
};

export class RemindersUnavailableError extends Error {
  status = 400;
  constructor() {
    super('Reminders need the database update (migration 082) first.');
    this.name = 'RemindersUnavailableError';
  }
}

const isMissing = (err: any) => err && (err.code === '42703' || err.code === 'PGRST204' || /remind_/.test(err.message || ''));

export async function saveReminder(
  admin: any,
  opts: { workspaceId: string; threadKey: string; remindAt: string | null; note?: string; userId: string; nowIso?: string }
): Promise<void> {
  const now = opts.nowIso || new Date().toISOString();
  const patch = {
    remind_at: opts.remindAt,
    remind_note: opts.remindAt ? (opts.note || '').trim().slice(0, 500) || null : null,
    remind_set_at: opts.remindAt ? now : null,
    remind_set_by: opts.remindAt ? opts.userId : null,
    updated_at: now,
  };
  const { error } = await admin
    .from('unibox_thread_states')
    .upsert({ workspace_id: opts.workspaceId, thread_key: opts.threadKey, ...patch }, { onConflict: 'workspace_id,thread_key' });
  if (isMissing(error)) throw new RemindersUnavailableError();
  if (error) throw new Error(error.message);
}

/**
 * The workspace's open reminders, soonest first. A reminder whose conversation got a reply after
 * it was set is cleared here. Returns null before migration 082.
 */
export async function listReminders(admin: any, workspaceId: string, nowMs: number = Date.now()) {
  const { data, error } = await admin
    .from('unibox_thread_states')
    .select('thread_key, remind_at, remind_note, remind_set_at')
    .eq('workspace_id', workspaceId)
    .not('remind_at', 'is', null)
    .order('remind_at', { ascending: true })
    .limit(200);
  if (isMissing(error)) return null;
  if (error) throw new Error(error.message);
  const rows = (data || []) as ReminderRow[];
  if (rows.length === 0) return [];

  const out: Array<ReminderRow & { due: boolean; subject: string; who: string }> = [];
  for (const row of rows) {
    const { data: msgs } = await admin
      .from('messages')
      .select('direction, subject, from_email, to_email, received_at')
      .eq('workspace_id', workspaceId)
      .eq('thread_key', row.thread_key)
      .order('received_at', { ascending: false })
      .limit(5);
    const list = msgs || [];
    const answered = list.some(
      (m: any) => m.direction === 'inbound' && row.remind_set_at && Date.parse(m.received_at) > Date.parse(row.remind_set_at)
    );
    if (answered || list.length === 0) {
      await admin
        .from('unibox_thread_states')
        .update({ remind_at: null, remind_note: null, remind_set_at: null, remind_set_by: null })
        .eq('workspace_id', workspaceId)
        .eq('thread_key', row.thread_key);
      continue;
    }
    const latest = list[0];
    out.push({
      ...row,
      due: Date.parse(row.remind_at) <= nowMs,
      subject: latest.subject || '(no subject)',
      who: latest.direction === 'inbound' ? latest.from_email : latest.to_email,
    });
  }
  return out;
}

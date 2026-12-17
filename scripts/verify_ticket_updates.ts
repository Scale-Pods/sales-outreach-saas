/* Ticket progress e-mails: who hears about what, and nothing unsafe gets into the mail. */
import assert from 'node:assert/strict';
import {
  buildCustomerTicketMail,
  buildTeamTicketMail,
  notifyTicketUpdate,
  ticketStatusLabel,
  type TicketForMail,
} from '../lib/support/ticket-updates';

const APP = 'https://sales.example.test';
const t: TicketForMail = {
  id: '11111111-1111-4111-8111-111111111111',
  ticket_number: 3,
  global_number: 42,
  subject: 'Inbox <b>disconnected</b>\r\nBcc: x@evil.test',
  status: 'open',
  priority: 'high',
  user_email: 'customer@example.com',
  workspace_id: 'ws-1',
  workspaces: { name: 'Acme' },
};

async function main() {
  // received: customer only
  const recv = buildCustomerTicketMail(t, { kind: 'received' }, APP)!;
  assert.ok(recv.subject.includes('#3'));
  assert.ok(!/[\r\n]/.test(recv.subject), 'subject is one line');
  assert.ok(!recv.html.includes('<b>disconnected</b>'), 'subject is escaped in html');
  assert.ok(recv.html.includes(`${APP}/dashboard/support`));
  assert.equal(buildTeamTicketMail(t, { kind: 'received' }, APP), null, 'team already gets the full new-ticket mail');

  // status change: both, with labels
  const prog = buildCustomerTicketMail(t, { kind: 'status', status: 'in_progress', previousStatus: 'open' }, APP)!;
  assert.ok(prog.subject.includes('Being worked on'));
  const teamProg = buildTeamTicketMail(t, { kind: 'status', status: 'in_progress', previousStatus: 'open', by: 'dev@scalepods.co' }, APP)!;
  assert.ok(teamProg.html.includes('dev@scalepods.co'));
  assert.ok(teamProg.html.includes(`${APP}/admin/email/tickets/${t.id}`));
  assert.ok(teamProg.subject.includes('SP-42'));
  const res = buildCustomerTicketMail(t, { kind: 'status', status: 'resolved' }, APP)!;
  assert.ok(res.subject.includes('Resolved'));
  // unchanged status: nobody
  assert.equal(buildCustomerTicketMail(t, { kind: 'status', status: 'open', previousStatus: 'open' }, APP), null);
  assert.equal(buildTeamTicketMail(t, { kind: 'status', status: 'open', previousStatus: 'open' }, APP), null);
  assert.equal(ticketStatusLabel('waiting_customer'), 'Waiting on you');

  // team reply: customer gets the text escaped, admin email not shown to customer
  const rep = buildCustomerTicketMail(t, { kind: 'team_reply', body: 'Try <script>x</script> reconnecting', by: 'dev@scalepods.co', status: 'waiting_customer' }, APP)!;
  assert.ok(rep.html.includes('&lt;script&gt;'));
  assert.ok(!rep.html.includes('<script>'));
  assert.ok(!rep.html.includes('dev@scalepods.co'), 'customer does not see which developer answered');
  const filesOnly = buildCustomerTicketMail(t, { kind: 'team_reply', body: '', files: 2 }, APP)!;
  assert.ok(filesOnly.text.includes('2 files attached'));
  assert.equal(buildCustomerTicketMail(t, { kind: 'team_reply', body: '  ' }, APP), null);

  // customer reply: team only, reply-to the customer
  assert.equal(buildCustomerTicketMail(t, { kind: 'customer_reply', body: 'still broken' }, APP), null);
  const cr = buildTeamTicketMail(t, { kind: 'customer_reply', body: 'still broken', files: 1 }, APP)! as { replyTo?: string; text: string };
  assert.equal(cr.replyTo, 'customer@example.com');
  assert.ok(cr.text.includes('1 file attached'));

  // no customer address: no customer mail
  assert.equal(buildCustomerTicketMail({ ...t, user_email: null }, { kind: 'received' }, APP), null);
  assert.equal(buildCustomerTicketMail({ ...t, user_email: 'not an email' }, { kind: 'received' }, APP), null);

  // notifyTicketUpdate: sends to the right people, never throws
  const sent: { to: string | string[]; subject: string; replyTo?: string }[] = [];
  const deps = {
    configured: () => true,
    loadTicket: async () => t,
    send: async (m: { to: string | string[]; subject: string; replyTo?: string }) => {
      sent.push(m);
      return true;
    },
    appUrl: APP,
    teamEmails: ['team@scalepods.co'],
  };
  let out = await notifyTicketUpdate(t.id, { kind: 'status', status: 'resolved', previousStatus: 'in_progress', by: 'dev@scalepods.co' }, deps);
  assert.deepEqual(out, { customer: true, team: true });
  assert.equal(sent.length, 2);
  assert.ok(sent.some((m) => m.to === 'customer@example.com'));
  assert.ok(sent.some((m) => Array.isArray(m.to) && m.to[0] === 'team@scalepods.co'));

  sent.length = 0;
  out = await notifyTicketUpdate(t.id, { kind: 'received' }, deps);
  assert.deepEqual(out, { customer: true, team: false });
  assert.equal(sent.length, 1);

  out = await notifyTicketUpdate(t.id, { kind: 'received' }, { ...deps, configured: () => false });
  assert.deepEqual(out, { customer: false, team: false });
  out = await notifyTicketUpdate(t.id, { kind: 'received' }, { ...deps, loadTicket: async () => { throw new Error('db down'); } });
  assert.deepEqual(out, { customer: false, team: false });
  out = await notifyTicketUpdate(t.id, { kind: 'status', status: 'resolved' }, { ...deps, send: async () => { throw new Error('smtp'); } });
  assert.deepEqual(out, { customer: false, team: false });

  console.log('ALL_TICKET_UPDATE_TESTS_PASS');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

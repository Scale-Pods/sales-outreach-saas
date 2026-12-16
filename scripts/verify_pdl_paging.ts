/**
 * K6: People Data Labs "Find more" uses PDL's own bookmark (scroll_token), so batch 2 brings
 * new people instead of the same ones again. Run: npx tsx scripts/verify_pdl_paging.ts
 */
import assert from 'node:assert/strict';
import { pdlLeadGenProvider } from '@/lib/lead-gen/adapters/pdl';
import { sanitizeIcpFilters, cleanPdlScrollToken } from '@/lib/lead-gen/filter-resolver';
import { createMemoryLeadGenStore, runLeadGenWaterfall } from '@/lib/lead-gen';

const person = (i: number) => ({
  full_name: `Person ${i}`,
  first_name: 'Person',
  last_name: String(i),
  job_title: 'CTO',
  job_company_name: `Co${i}`,
  job_company_website: `co${i}.com`,
  linkedin_url: `linkedin.com/in/p${i}`,
  work_email: `p${i}@co${i}.com`,
});
const bodies: any[] = [];
let respond: (body: any) => { status: number; json: any } = () => ({ status: 200, json: { data: [] } });
(globalThis as any).fetch = async (_url: string, init: any) => {
  const body = JSON.parse(init.body);
  bodies.push(body);
  const r = respond(body);
  return new Response(JSON.stringify(r.json), { status: r.status, headers: { 'content-type': 'application/json' } });
};

(async () => {
  let ok = 0;
  // A. first batch sends no bookmark and hands back PDL's token
  respond = () => ({ status: 200, json: { data: [person(1), person(2)], scroll_token: 'tok_1' } });
  const first = await pdlLeadGenProvider.searchLeads({ titles: ['CTO'], limit: 2, revealMode: 'email_only' } as any, 'key');
  assert.equal(bodies.at(-1).scroll_token, undefined);
  assert.equal(first.nextCursor, 'tok_1');
  assert.equal(first.leads.length, 2);
  ok++; console.log('ok A: first batch returns a bookmark');

  // B. batch 2 sends the bookmark
  respond = (b) => ({ status: 200, json: { data: b.scroll_token === 'tok_1' ? [person(3)] : [person(1)], scroll_token: 'tok_2' } });
  const second = await pdlLeadGenProvider.searchLeads({ titles: ['CTO'], limit: 2, page: 2, pdlScrollToken: 'tok_1', revealMode: 'email_only' } as any, 'key');
  assert.equal(bodies.at(-1).scroll_token, 'tok_1');
  assert.equal(second.leads[0].email, 'p3@co3.com');
  ok++; console.log('ok B: batch 2 continues where batch 1 stopped');

  // C. PDL's 404 means nobody is left: no error, no bookmark
  respond = () => ({ status: 404, json: { error: { message: 'No records were found' } } });
  const done = await pdlLeadGenProvider.searchLeads({ titles: ['CTO'], limit: 2, page: 3, pdlScrollToken: 'tok_2' } as any, 'key');
  assert.equal(done.error, undefined);
  assert.equal(done.nextCursor, null);
  assert.equal(done.leads.length, 0);
  ok++; console.log('ok C: end of results is not shown as an error');

  // D. a bookmark is kept only on later batches and only when it looks like one
  assert.equal(sanitizeIcpFilters({ limit: 5, pdlScrollToken: 'tok_1' } as any).pdlScrollToken, undefined);
  assert.equal(sanitizeIcpFilters({ limit: 5, page: 2, pdlScrollToken: 'tok_1' } as any).pdlScrollToken, 'tok_1');
  assert.equal(cleanPdlScrollToken('bad token; drop table'), undefined);
  assert.equal(cleanPdlScrollToken('x'.repeat(2001)), undefined);
  ok++; console.log('ok D: bookmark cleaned');

  // E. the waterfall passes the bookmark on, reports the next one, and doesn't store it in the job
  respond = (b) => ({ status: 200, json: { data: b.scroll_token === 'tok_9' ? [person(7)] : [person(1)], scroll_token: 'tok_10' } });
  const store = createMemoryLeadGenStore();
  let storedFilters: any = null;
  const origCreate = store.createJob.bind(store);
  store.createJob = async (args: any) => { storedFilters = args.icpFilters; return origCreate(args); };
  process.env.PEOPLE_DATALAB_API_KEY = 'key';
  const res = await runLeadGenWaterfall({
    workspaceId: '00000000-0000-4000-8000-000000000001',
    icpFilters: sanitizeIcpFilters({ titles: ['CTO'], limit: 1, page: 2, pdlScrollToken: 'tok_9', revealMode: 'email_only' } as any),
    targetCount: 1,
    providerOrder: ['pdl'],
    store,
  } as any);
  assert.equal(bodies.at(-1).scroll_token, 'tok_9');
  assert.equal(res.leads[0]?.email, 'p7@co7.com');
  assert.equal(res.next_cursors?.pdl, 'tok_10');
  assert.equal(storedFilters?.pdlScrollToken, undefined);
  ok++; console.log('ok E: waterfall carries the bookmark');

  console.log(`\n${ok}/5 passed`);
})().catch((e) => { console.error(e); process.exit(1); });

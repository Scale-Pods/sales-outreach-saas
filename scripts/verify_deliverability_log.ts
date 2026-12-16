// Checks the daily-log grouping used by the deliverability agent view.
import { groupCyclesByDay } from '../components/email/SupabaseAgentsView';
let pass = 0, fail = 0;
const ok = (c: boolean, m: string) => { if (c) pass++; else { fail++; console.log('FAIL', m); } };
const now = Date.now();
const iso = (msAgo: number) => new Date(now - msAgo).toISOString();
const g = groupCyclesByDay([
  { id: 'a', created_at: iso(3 * 86_400_000) },
  { id: 'b', created_at: iso(60_000) },
  { id: 'c', created_at: iso(120_000) },
  { id: 'd', created_at: iso(86_400_000 + 1000) },
]);
ok(g[0].day === 'Today', 'first group is Today');
ok(g[0].items.map((x) => x.id).join() === 'b,c', 'today newest first');
ok(g[1].day === 'Yesterday', 'second group is Yesterday');
ok(g.length === 3 && g[2].items[0].id === 'a', 'older day grouped last');
ok(groupCyclesByDay([]).length === 0, 'empty input');
console.log(`${pass}/${pass + fail}`);
process.exit(fail ? 1 : 0);

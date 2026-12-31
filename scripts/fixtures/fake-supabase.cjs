/**
 * Small in-memory stand-in for the Supabase JS query builder, for tests that run
 * real server code (e.g. the dispatcher) without a database.
 * Supports: select (count/head), eq, neq, in, is, lt, lte, gt, gte, not(col,'is',null),
 * or("a.is.null,b.lte.x,c.not.is.null"), order, limit, range, single, maybeSingle,
 * insert, update, upsert, delete, rpc (custom handlers). Unknown filters throw so
 * tests fail loudly instead of silently matching everything.
 */
function createFakeSupabase(seed = {}, rpcHandlers = {}, options = {}) {
  // options.maxRows: emulate PostgREST's default row cap (1000 in Supabase) on selects.
  const maxRows = options.maxRows || Infinity;
  // options.unique: { table: [['col_a', 'col_b'], ...] } makes inserts fail with 23505 on a repeat.
  const uniques = options.unique || {};
  const tables = {};
  for (const [k, rows] of Object.entries(seed)) tables[k] = rows.map((r) => ({ ...r }));
  const log = [];
  let idSeq = 1;
  const table = (name) => (tables[name] = tables[name] || []);

  const parseVal = (v) => {
    if (v === 'null') return null;
    if (v === 'true') return true;
    if (v === 'false') return false;
    return v;
  };
  const cmp = (a, b) => {
    if (a === null || a === undefined || b === null || b === undefined) return NaN;
    const da = Date.parse(a), db = Date.parse(b);
    if (typeof a === 'string' && typeof b === 'string' && !Number.isNaN(da) && !Number.isNaN(db) && /\d{4}-\d{2}-\d{2}/.test(a)) return da - db;
    return a < b ? -1 : a > b ? 1 : 0;
  };
  const test = (row, col, op, val) => {
    const v = String(col).includes('.')
      ? String(col).split('.').reduce((o, k) => (o == null ? undefined : o[k]), row)
      : row[col];
    switch (op) {
      case 'eq': return v === val || (v != null && val != null && String(v) === String(val));
      case 'neq': return !(v === val || String(v) === String(val));
      case 'is': return val === null ? v === null || v === undefined : v === val;
      case 'in': return val.some((x) => String(x) === String(v));
      case 'lt': return cmp(v, val) < 0;
      case 'lte': return cmp(v, val) <= 0;
      case 'gt': return cmp(v, val) > 0;
      case 'gte': return cmp(v, val) >= 0;
      case 'ilike': return typeof v === 'string' && new RegExp('^' + String(val).replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/%/g, '.*') + '$', 'i').test(v);
      default: throw new Error('fake-supabase: unsupported op ' + op);
    }
  };

  function builder(name) {
    const st = { filters: [], orders: [], limit: null, range: null, mode: 'select', payload: null, single: null, count: null, head: false, returning: false, onConflict: null };
    const b = {
      select(cols, opts = {}) {
        if (st.mode !== 'select') st.returning = true;
        // Embeds like rel(*), rel(a, b) or rel!inner(a); joined by <rel minus s>_id.
        st.embeds = [...String(cols || '').matchAll(/(\w+)(!inner)?\(([^()]*)\)/g)].map((m) => ({ rel: m[1], inner: !!m[2] }));
        st.count = opts.count || null; st.head = !!opts.head; return b;
      },
      eq(c, v) { st.filters.push((r) => test(r, c, 'eq', v)); return b; },
      neq(c, v) { st.filters.push((r) => test(r, c, 'neq', v)); return b; },
      is(c, v) { st.filters.push((r) => test(r, c, 'is', v)); return b; },
      in(c, v) { st.filters.push((r) => test(r, c, 'in', v)); return b; },
      lt(c, v) { st.filters.push((r) => test(r, c, 'lt', v)); return b; },
      lte(c, v) { st.filters.push((r) => test(r, c, 'lte', v)); return b; },
      gt(c, v) { st.filters.push((r) => test(r, c, 'gt', v)); return b; },
      gte(c, v) { st.filters.push((r) => test(r, c, 'gte', v)); return b; },
      ilike(c, v) { st.filters.push((r) => test(r, c, 'ilike', v)); return b; },
      not(c, op, v) { const val = parseVal(String(v)); st.filters.push((r) => !test(r, c, op, val)); return b; },
      or(expr) {
        // Split on commas outside double quotes; PostgREST quotes values like "<id@host>".
        // Also keeps in.(a,"b") lists whole: commas inside parentheses don't split.
        const raw = String(expr).match(/(?:[^,"(]|"(?:[^"\\]|\\.)*"|\((?:[^)"]|"(?:[^"\\]|\\.)*")*\))+/g) || [];
        const unq = (x) => (/^".*"$/.test(x) ? x.slice(1, -1).replace(/\\(.)/g, '$1') : parseVal(x));
        const parts = raw.map((p) => {
          const inM = p.match(/^([\w]+)\.in\.\((.*)\)$/);
          if (inM) {
            const items = inM[2].match(/"(?:[^"\\]|\\.)*"|[^,]+/g) || [];
            return [inM[1], 'in', items.map(unq)];
          }
          const notIn = p.match(/^([\w]+)\.not\.in\.\((.*)\)$/);
          if (notIn) return [notIn[1], 'in', (notIn[2].match(/"(?:[^"\\]|\\.)*"|[^,]+/g) || []).map(unq), true];
          const neg = p.match(/^([\w]+)\.not\.(eq|neq|is|lt|lte|gt|gte)\.(.*)$/);
          if (neg) return [neg[1], neg[2], parseVal(neg[3]), true];
          const m = p.match(/^([\w]+)\.(eq|neq|is|lt|lte|gt|gte)\.(.*)$/);
          if (!m) throw new Error('fake-supabase: unsupported or() part ' + p);
          const v = /^".*"$/.test(m[3]) ? m[3].slice(1, -1).replace(/\\(.)/g, '$1') : parseVal(m[3]);
          return [m[1], m[2], v];
        });
        st.filters.push((r) => parts.some(([c, op, v, negate]) => (negate ? !test(r, c, op, v) : test(r, c, op, v))));
        return b;
      },
      order(c, opts = {}) { st.orders.push([c, opts.ascending !== false, opts.nullsFirst]); return b; },
      limit(n) { st.limit = n; return b; },
      range(a, z) { st.range = [a, z]; return b; },
      single() { st.single = 'single'; return b; },
      maybeSingle() { st.single = 'maybe'; return b; },
      insert(p) { st.mode = 'insert'; st.payload = p; return b; },
      update(p) { st.mode = 'update'; st.payload = p; return b; },
      upsert(p, opts = {}) { st.mode = 'upsert'; st.payload = p; st.onConflict = opts.onConflict || 'id'; st.ignoreDuplicates = Boolean(opts.ignoreDuplicates); return b; },
      delete() { st.mode = 'delete'; return b; },
      then(resolve, reject) { try { resolve(run()); } catch (e) { reject ? reject(e) : resolve({ data: null, error: { message: e.message } }); } },
    };
    function embedRow(r) {
      if (!st.embeds || st.embeds.length === 0) return r;
      const out = { ...r };
      for (const { rel } of st.embeds) {
        const fk = rel.replace(/s$/, '') + '_id';
        out[rel] = (tables[rel] || []).find((x) => String(x.id) === String(r[fk])) || null;
      }
      return out;
    }
    function matches() {
      if (st.mode !== 'select') return table(name).filter((r) => st.filters.every((f) => f(r)));
      return table(name)
        .map(embedRow)
        .filter((r) => (st.embeds || []).every((e) => !e.inner || r[e.rel]))
        .filter((r) => st.filters.every((f) => f(r)));
    }
    function shape(rows) {
      if (st.single) {
        if (rows.length === 0) return st.single === 'single' ? { data: null, error: { message: 'no rows', code: 'PGRST116' } } : { data: null, error: null };
        return { data: { ...rows[0] }, error: null };
      }
      return { data: rows.map((r) => ({ ...r })), error: null, count: rows.length };
    }
    function run() {
      const now = new Date().toISOString();
      if (st.mode === 'select') {
        let rows = matches();
        for (const [c, asc, nullsFirst] of [...st.orders].reverse()) {
          rows = [...rows].sort((a, z) => {
            const av = a[c], zv = z[c];
            const an = av == null, zn = zv == null;
            if (an || zn) return an && zn ? 0 : (an ? (nullsFirst ? -1 : 1) : (nullsFirst ? 1 : -1));
            const d = cmp(av, zv);
            return asc ? d : -d;
          });
        }
        const total = rows.length;
        if (st.range) rows = rows.slice(st.range[0], st.range[1] + 1);
        if (st.limit != null) rows = rows.slice(0, st.limit);
        if (!st.head) rows = rows.slice(0, maxRows);
        if (st.head) return { data: null, error: null, count: total };
        const out = shape(rows);
        if (st.count) out.count = total;
        return out;
      }
      if (st.mode === 'insert' || st.mode === 'upsert') {
        const list = Array.isArray(st.payload) ? st.payload : [st.payload];
        const out = [];
        for (const p of list) {
          let existing = null;
          if (st.mode === 'upsert') {
            const keys = String(st.onConflict).split(',').map((k) => k.trim());
            existing = table(name).find((r) => keys.every((k) => r[k] !== undefined && String(r[k]) === String(p[k])));
          }
          if (st.mode === 'insert') {
            const dup = (uniques[name] || []).some((cols) =>
              table(name).some((r) => cols.every((k) => r[k] !== undefined && String(r[k]) === String(p[k])))
            );
            if (dup) return { data: null, error: { code: '23505', message: 'duplicate key value violates unique constraint' } };
          }
          if (existing && st.ignoreDuplicates) continue;
          if (existing) { Object.assign(existing, p); out.push(existing); }
          else { const row = { id: p.id || `fake-${name}-${idSeq++}`, created_at: now, ...p }; table(name).push(row); out.push(row); }
          log.push({ table: name, op: st.mode, row: { ...p } });
        }
        return shape(out);
      }
      if (st.mode === 'update') {
        const rows = matches();
        for (const r of rows) Object.assign(r, st.payload);
        log.push({ table: name, op: 'update', payload: { ...st.payload }, count: rows.length });
        return shape(rows);
      }
      if (st.mode === 'delete') {
        const rows = matches();
        tables[name] = table(name).filter((r) => !rows.includes(r));
        return shape(rows);
      }
      throw new Error('fake-supabase: bad mode');
    }
    return b;
  }

  return {
    tables,
    log,
    from: (name) => builder(name),
    rpc: async (fn, args) => {
      if (rpcHandlers[fn]) return rpcHandlers[fn](args, tables);
      return { data: null, error: null };
    },
  };
}

module.exports = { createFakeSupabase };

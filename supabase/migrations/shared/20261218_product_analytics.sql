-- First-party product analytics: page views, clicks, scroll depth and flows, recorded after the
-- visitor answers the cookie banner. "Accept necessary" rows carry no visitor or account id.
-- Read only by the developer portal (service role).
-- No IP address, no typed values and no screen recording are stored.

create table if not exists public.analytics_events (
    id           bigint generated always as identity primary key,
    created_at   timestamptz not null default now(),
    visitor_id   uuid,            -- empty when the visitor chose "necessary only"
    session_id   uuid not null,
    user_id      uuid,            -- set when signed in
    workspace_id uuid,
    type         text not null check (type in ('pageview', 'click', 'rage', 'leave')),
    path         text not null,
    referrer     text,            -- outside host only
    device       text not null default 'desktop' check (device in ('desktop', 'tablet', 'mobile')),
    vw           int,
    vh           int,
    x            int,             -- click: 0..1000 of the window width
    y            int,             -- click: pixels from the top of the page
    page_h       int,
    element      text,            -- label of the button or link, never a typed value
    interactive  boolean,         -- false = clicked something that does nothing ("dead click")
    duration_ms  int,             -- leave: visible time on the page
    scroll_pct   int              -- leave: furthest point reached, 0..100
);
alter table public.analytics_events alter column visitor_id drop not null; -- for an earlier copy of this table
create index if not exists idx_analytics_events_created on public.analytics_events (created_at desc);
create index if not exists idx_analytics_events_path on public.analytics_events (path, created_at desc);
create index if not exists idx_analytics_events_user on public.analytics_events (user_id, created_at desc);
create index if not exists idx_analytics_events_visitor on public.analytics_events (visitor_id, created_at desc);

-- proof of each cookie choice; a "necessary only" choice carries no visitor id
create table if not exists public.cookie_consent_log (
    id         bigint generated always as identity primary key,
    created_at timestamptz not null default now(),
    analytics  boolean not null,
    visitor_id uuid,
    user_id    uuid
);
create index if not exists idx_cookie_consent_log_created on public.cookie_consent_log (created_at desc);

-- server only: no policies, so browsers can never read or write these
alter table public.analytics_events enable row level security;
alter table public.cookie_consent_log enable row level security;

create or replace function public.analytics_report(p_from timestamptz default null, p_to timestamptz default null)
returns jsonb language sql stable security definer set search_path = public as $$
with ev as (
    select * from analytics_events
    where (p_from is null or created_at >= p_from) and (p_to is null or created_at <= p_to)
),
sess as (
    select session_id,
           count(*) filter (where type = 'pageview') as views,
           coalesce(sum(duration_ms) filter (where type = 'leave'), 0) as ms
    from ev group by session_id
),
pv as (
    select session_id, path,
           lead(path) over w as next_path,
           row_number() over w as n
    from ev where type = 'pageview'
    window w as (partition by session_id order by created_at, id)
)
select jsonb_build_object(
    'totals', jsonb_build_object(
        'visitors', (select count(distinct visitor_id) from ev),
        'users', (select count(distinct user_id) from ev),
        'sessions', (select count(*) from sess),
        'anonymousSessions', (select count(distinct session_id) from ev where visitor_id is null),
        'pageviews', (select count(*) from ev where type = 'pageview'),
        'clicks', (select count(*) from ev where type = 'click'),
        'rageClicks', (select count(*) from ev where type = 'rage'),
        'deadClicks', (select count(*) from ev where type = 'click' and interactive is false),
        'avgSessionMs', (select coalesce(round(avg(ms)), 0) from sess),
        'bounced', (select count(*) from sess where views = 1),
        'newVisitors', (select count(distinct e.visitor_id) from ev e
                        where p_from is null or not exists (select 1 from analytics_events o where o.visitor_id = e.visitor_id and o.created_at < p_from))
    ),
    'days', (select coalesce(jsonb_agg(d order by d.day), '[]') from (
        select to_char(created_at at time zone 'UTC', 'YYYY-MM-DD') as day,
               count(distinct visitor_id) as visitors,
               count(*) filter (where type = 'pageview') as views,
               count(*) filter (where type = 'click') as clicks
        from ev group by 1 order by 1 desc limit 90) d),
    'pages', (select coalesce(jsonb_agg(p order by p.views desc), '[]') from (
        select path,
               count(*) filter (where type = 'pageview') as views,
               count(distinct visitor_id) as visitors,
               count(*) filter (where type = 'click') as clicks,
               count(*) filter (where type = 'rage') as rage,
               coalesce(round(avg(duration_ms) filter (where type = 'leave')), 0) as "avgMs",
               coalesce(round(avg(scroll_pct) filter (where type = 'leave')), 0) as scroll
        from ev group by path order by 2 desc limit 100) p),
    'clicks', (select coalesce(jsonb_agg(c order by c.clicks desc), '[]') from (
        select path, coalesce(element, '(page)') as element, coalesce(bool_and(interactive), false) as interactive,
               count(*) as clicks, count(distinct visitor_id) as visitors
        from ev where type = 'click' group by 1, 2 order by 4 desc limit 100) c),
    'flows', (select coalesce(jsonb_agg(f order by f.times desc), '[]') from (
        select path as "from", next_path as "to", count(*) as times
        from pv where next_path is not null and next_path <> path group by 1, 2 order by 3 desc limit 60) f),
    'entries', (select coalesce(jsonb_agg(a order by a.times desc), '[]') from (
        select path, count(*) as times from pv where n = 1 group by 1 order by 2 desc limit 15) a),
    'exits', (select coalesce(jsonb_agg(z order by z.times desc), '[]') from (
        select path, count(*) as times from pv where next_path is null group by 1 order by 2 desc limit 15) z),
    'referrers', (select coalesce(jsonb_agg(r order by r.times desc), '[]') from (
        select referrer as host, count(distinct session_id) as times from ev where referrer is not null group by 1 order by 2 desc limit 15) r),
    'devices', (select coalesce(jsonb_agg(v order by v.sessions desc), '[]') from (
        select device, count(distinct session_id) as sessions from ev group by 1) v),
    'people', (select coalesce(jsonb_agg(u order by u."lastSeen" desc), '[]') from (
        select user_id as "userId",
               case when user_id is null then visitor_id end as "visitorId",
               (array_agg(workspace_id order by created_at desc) filter (where workspace_id is not null))[1] as "workspaceId",
               count(distinct session_id) as sessions,
               count(*) filter (where type = 'pageview') as views,
               count(*) filter (where type = 'click') as clicks,
               coalesce(sum(duration_ms) filter (where type = 'leave'), 0) as ms,
               min(created_at) as "firstSeen",
               max(created_at) as "lastSeen"
        from ev where user_id is not null or visitor_id is not null
        group by 1, 2 order by max(created_at) desc limit 500) u),
    'consent', (select jsonb_build_object(
        'all', count(*) filter (where analytics),
        'necessary', count(*) filter (where not analytics))
        from cookie_consent_log
        where (p_from is null or created_at >= p_from) and (p_to is null or created_at <= p_to))
);
$$;

create or replace function public.analytics_heatmap(p_path text, p_device text, p_from timestamptz default null, p_to timestamptz default null)
returns jsonb language sql stable security definer set search_path = public as $$
with ev as (
    select * from analytics_events
    where path = p_path and device = p_device
      and (p_from is null or created_at >= p_from) and (p_to is null or created_at <= p_to)
)
select jsonb_build_object(
    'clicks', (select count(*) from ev where type = 'click'),
    'views', (select count(*) from ev where type = 'pageview'),
    'vw', (select round(percentile_cont(0.5) within group (order by vw)) from ev where vw is not null),
    'vh', (select round(percentile_cont(0.5) within group (order by vh)) from ev where vh is not null),
    'pageH', (select max(page_h) from ev),
    -- clicks bucketed into cells, so the answer stays small however busy the page is
    'points', (select coalesce(jsonb_agg(jsonb_build_array(cx, cy, n)), '[]') from (
        select (x / 10) * 10 + 5 as cx, (y / 16) * 16 + 8 as cy, count(*) as n
        from ev where type = 'click' and x is not null and y is not null
        group by 1, 2 order by 3 desc limit 3000) c),
    'elements', (select coalesce(jsonb_agg(t order by t.clicks desc), '[]') from (
        select coalesce(element, '(page)') as element, count(*) as clicks, coalesce(bool_and(interactive), false) as interactive
        from ev where type = 'click' group by 1 order by 2 desc limit 15) t),
    -- how many page visits reached at least each tenth of the page
    'depth', (select jsonb_agg(jsonb_build_object('pct', g * 10, 'reached',
        (select count(*) from ev where type = 'leave' and scroll_pct >= g * 10)) order by g) from generate_series(1, 10) g)
);
$$;

-- events older than the retention period are removed by the app
create or replace function public.analytics_purge(p_days int default 180)
returns void language sql security definer set search_path = public as $$
    delete from analytics_events where created_at < now() - make_interval(days => greatest(p_days, 30));
$$;

revoke all on function public.analytics_report(timestamptz, timestamptz) from public, anon, authenticated;
revoke all on function public.analytics_heatmap(text, text, timestamptz, timestamptz) from public, anon, authenticated;
revoke all on function public.analytics_purge(int) from public, anon, authenticated;
grant execute on function public.analytics_report(timestamptz, timestamptz) to service_role;
grant execute on function public.analytics_heatmap(text, text, timestamptz, timestamptz) to service_role;
grant execute on function public.analytics_purge(int) to service_role;

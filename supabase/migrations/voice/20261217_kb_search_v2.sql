-- Knowledge-base search v2: better ranking, a short matching snippet per passage and a list of results
-- (used by the "Test it" box). Same name and arguments as before, so the live call tool keeps working.
-- Safe to run more than once.
create or replace function public.voice_kb_search(p_workspace_id uuid, p_agent_id uuid, p_token text, p_query text, p_limit int default 4)
returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v_q tsquery; v_text text; v_hits int; v_items jsonb;
begin
    if not public.voice_verify_token(p_workspace_id, p_token) then
        return jsonb_build_object('ok', false, 'text', 'Knowledge base unavailable.');
    end if;
    begin
        v_q := replace(plainto_tsquery('english', coalesce(p_query, ''))::text, ' & ', ' | ')::tsquery;
    exception when others then v_q := null;
    end;
    if v_q is null or v_q::text = '' then
        return jsonb_build_object('ok', true, 'hits', 0, 'terms', '', 'items', '[]'::jsonb, 'text', 'No question was given.');
    end if;
    with hits as (
        -- rank 1 = divide by passage length, so a long page does not beat a short, on-topic one;
        -- the page title counts more than the body (weight A vs D) because it says what the page is about
        select c.title, c.url, c.content,
               ts_rank_cd(setweight(to_tsvector('english', coalesce(c.title, '')), 'A') || setweight(to_tsvector('english', c.content), 'D'), v_q, 1) as rank,
               ts_headline('english', c.content, v_q, 'StartSel=<<, StopSel=>>, MaxWords=55, MinWords=20, MaxFragments=2, FragmentDelimiter= … ') as snip
          from public.voice_kb_chunks c
         where c.workspace_id = p_workspace_id
           and (c.agent_id = p_agent_id or c.agent_id is null)
           and c.tsv @@ v_q
         order by rank desc
         limit greatest(1, least(coalesce(p_limit, 4), 8))
    )
    select count(*),
           coalesce(jsonb_agg(jsonb_build_object('title', coalesce(nullif(title, ''), 'Info'), 'url', url, 'snippet', snip, 'score', round(rank::numeric, 3)) order by rank desc), '[]'::jsonb),
           string_agg(coalesce(nullif(title, ''), 'Info') || ': ' || left(content, 1200), E'\n---\n' order by rank desc)
      into v_hits, v_items, v_text
      from hits;
    return jsonb_build_object('ok', true, 'hits', v_hits, 'terms', v_q::text, 'items', v_items,
        'text', coalesce(v_text, 'Nothing about that in the knowledge base. Say you will check with the team and follow up — do not guess.'));
end;
$$;

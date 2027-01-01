-- Online hosting, fixes found in testing. Compatible with pages opened before it ran.

/* A result belongs to two particular opponents. Bracket matches keep their id
   when a correction changes who plays in them, so the pair is remembered. */
alter table beerpong.submissions add column a text, add column b text;
update beerpong.submissions s
  set a = beerpong.find_match(t.state, s.match_id) ->> 'a', b = beerpong.find_match(t.state, s.match_id) ->> 'b'
  from beerpong.tournaments t where t.code = s.code;

/** Plain one-line text; '' when there is nothing to see in it. */
create or replace function beerpong.clean(p text, p_max int) returns text
language sql immutable set search_path = '' as $$
  select case when regexp_replace(x, '[\s\u200C\u200D\u2800\u3164\u115F\u1160\uFFA0\uFE00-\uFE0F]', '', 'g') = ''
    then '' else x end
  from (select left(btrim(regexp_replace(regexp_replace(coalesce(p, ''),
      '[\u00AD\u200B\u200E\u200F\u202A-\u202E\u2060-\u2069\uFEFF]', '', 'g'),
      '[[:cntrl:][:space:]]+', ' ', 'g')), p_max) as x) c
$$;

/* 64 teams in one group make over two thousand matches. */
create or replace function beerpong.check_state(p jsonb) returns void
language plpgsql immutable set search_path = '' as $$
begin
  if p is null or jsonb_typeof(p) <> 'object' or length(p::text) > 1000000 then
    raise exception 'bad_input';
  end if;
end $$;

/* The phone may choose the team's token, so that it can repeat a sign-up whose
   answer got lost and receive the same team. */
drop function public.bp_join(text, text, jsonb);
create function public.bp_join(p_code text, p_name text, p_players jsonb, p_token text default null)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare t beerpong.tournaments; r jsonb; v_id text;
begin
  t := beerpong.grab(p_code);
  if p_token is not null then
    if p_token !~ '^[0-9a-f]{32}$' then raise exception 'bad_input'; end if;
    select id into v_id from beerpong.teams where code = t.code and token_hash = beerpong.hash(p_token);
    if found then return jsonb_build_object('team', v_id, 'token', p_token); end if;
  end if;
  if not t.open then raise exception 'closed'; end if;
  r := beerpong.add_team(t, p_name, p_players);
  if p_token is not null then
    update beerpong.teams set token_hash = beerpong.hash(p_token) where id = r ->> 'team';
    r := jsonb_build_object('team', r ->> 'team', 'token', p_token);
  end if;
  perform beerpong.touch(t.code);
  return r;
end $$;

create or replace function public.bp_submit(p_code text, p_team text, p_token text, p_match text, p_result jsonb)
returns void language plpgsql volatile security definer set search_path = '' as $$
declare t beerpong.tournaments; m jsonb;
begin
  t := beerpong.grab(p_code);
  if not beerpong.owns_team(t.code, p_team, p_token) then raise exception 'bad_key'; end if;
  m := beerpong.find_match(t.state, p_match);
  if not t.allow_results or m is null or coalesce((m ->> 'done')::boolean, false)
     or m ->> 'a' is null or m ->> 'b' is null or p_team not in (m ->> 'a', m ->> 'b')
     -- filled in on a phone that has not yet heard the opponents changed
     or coalesce(p_result ->> 'a', m ->> 'a') <> m ->> 'a'
     or coalesce(p_result ->> 'b', m ->> 'b') <> m ->> 'b' then
    raise exception 'closed';
  end if;
  insert into beerpong.submissions (code, match_id, team_id, a, b, result)
    values (t.code, p_match, p_team, m ->> 'a', m ->> 'b', jsonb_build_object(
      'cupsA', beerpong.num(p_result -> 'cupsA'), 'cupsB', beerpong.num(p_result -> 'cupsB'),
      'blowsA', beerpong.num(p_result -> 'blowsA'), 'blowsB', beerpong.num(p_result -> 'blowsB'),
      'scorersA', beerpong.pair(p_result -> 'scorersA'), 'scorersB', beerpong.pair(p_result -> 'scorersB'),
      'blowersA', beerpong.pair(p_result -> 'blowersA'), 'blowersB', beerpong.pair(p_result -> 'blowersB')))
    on conflict (code, match_id, team_id) do update
      set result = excluded.result, a = excluded.a, b = excluded.b;
  perform beerpong.touch(t.code);
end $$;

create or replace function public.bp_host_get(p_code text, p_key text, p_rev bigint default 0, p_state_rev bigint default 0)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare t beerpong.tournaments;
begin
  select * into t from beerpong.tournaments where code = upper(p_code) and expires_at > now();
  if not found then raise exception 'not_found'; end if;
  if t.host_hash <> beerpong.hash(p_key) then raise exception 'bad_key'; end if;
  if t.rev = p_rev then return jsonb_build_object('rev', t.rev); end if;
  return jsonb_build_object(
    'rev', t.rev, 'state_rev', t.state_rev, 'code', t.code, 'name', t.name, 'max', t.max_teams,
    'allow', t.allow_results, 'open', t.open, 'teams', beerpong.teams_json(t.code),
    'state', case when t.state_rev <> p_state_rev then t.state end,
    'subs', (select coalesce(jsonb_agg(jsonb_build_object('match', match_id, 'team', team_id, 'a', a, 'b', b, 'result', result)
        order by match_id, team_id), '[]') from beerpong.submissions where code = t.code));
end $$;

create or replace function public.bp_host_push(p_code text, p_key text, p_state_rev bigint, p_force boolean, p_state jsonb,
  p_name text, p_max int, p_allow boolean, p_open boolean)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare t beerpong.tournaments;
begin
  t := beerpong.grab_host(p_code, p_key);
  perform beerpong.check_state(p_state);
  if t.state_rev <> p_state_rev and not coalesce(p_force, false) then raise exception 'conflict'; end if;
  if p_max is null or p_max not between 2 and 64 or beerpong.clean(p_name, 40) = '' then
    raise exception 'bad_input';
  end if;
  update beerpong.tournaments set state = p_state, state_rev = state_rev + 1, rev = rev + 1,
      name = beerpong.clean(p_name, 40), max_teams = p_max,
      allow_results = coalesce(p_allow, true), open = coalesce(p_open, false)
    where code = t.code returning * into t;
  -- nothing left to confirm: recorded, no longer exists, or other teams play it now
  delete from beerpong.submissions s
    using (select c.match_id, beerpong.find_match(t.state, c.match_id) as m
      from (select distinct match_id from beerpong.submissions where code = t.code) c) x
    where s.code = t.code and s.match_id = x.match_id
      and (coalesce((x.m ->> 'done')::boolean, x.m is null)
        or x.m ->> 'a' is distinct from s.a or x.m ->> 'b' is distinct from s.b);
  return jsonb_build_object('rev', t.rev, 'state_rev', t.state_rev);
end $$;

/** The host stops: nobody can join or send results, everybody can still look. */
create function public.bp_host_close(p_code text, p_key text)
returns void language plpgsql volatile security definer set search_path = '' as $$
declare t beerpong.tournaments;
begin
  t := beerpong.grab_host(p_code, p_key);
  update beerpong.tournaments set open = false, allow_results = false where code = t.code;
  delete from beerpong.submissions where code = t.code;
  perform beerpong.touch(t.code);
end $$;

do $$
declare f regprocedure;
begin
  for f in select p.oid::regprocedure from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname in ('bp_join', 'bp_host_close')
  loop
    execute format('revoke all on function %s from public, authenticated', f);
    execute format('grant execute on function %s to anon', f);
  end loop;
end $$;
notify pgrst, 'reload schema';

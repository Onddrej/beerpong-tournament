-- Online hosting of a tournament.
-- Nothing here is reachable directly: the tables live in a schema that is not
-- exposed, and the public key may only call the bp_* functions at the bottom.

create schema if not exists beerpong;
revoke all on schema beerpong from public;

create table beerpong.tournaments (
  code          text primary key,
  host_hash     text not null,
  name          text not null,
  max_teams     int  not null,
  allow_results boolean not null,
  open          boolean not null default true,
  state         jsonb not null,
  state_rev     bigint not null default 1,   -- changes only when the host saves
  rev           bigint not null default 1,   -- changes with anything visible
  created_at    timestamptz not null default now(),
  expires_at    timestamptz not null default now() + interval '30 days'
);

create table beerpong.teams (
  id         text primary key,
  code       text not null references beerpong.tournaments on delete cascade,
  seq        bigint generated always as identity,
  name       text not null,
  players    jsonb not null,
  token_hash text not null
);
create unique index teams_name on beerpong.teams (code, lower(name));

create table beerpong.submissions (
  code     text not null references beerpong.tournaments on delete cascade,
  match_id text not null,
  team_id  text not null references beerpong.teams on delete cascade,
  result   jsonb not null,
  primary key (code, match_id, team_id)
);
create index submissions_team on beerpong.submissions (team_id);

create table beerpong.creations (
  bucket text not null,
  hour   timestamptz not null,
  n      int not null,
  primary key (bucket, hour)
);

alter table beerpong.tournaments enable row level security;
alter table beerpong.teams       enable row level security;
alter table beerpong.submissions enable row level security;
alter table beerpong.creations   enable row level security;
revoke all on all tables in schema beerpong from public, anon, authenticated;

/* ---------- helpers ---------- */

create function beerpong.hash(p text) returns text
language sql immutable set search_path = '' as
$$ select encode(sha256(convert_to(coalesce(p, ''), 'UTF8')), 'hex') $$;

create function beerpong.secret() returns text
language sql volatile set search_path = '' as
$$ select replace(gen_random_uuid()::text, '-', '') $$;

/** Six characters nobody can misread: no 0/O, 1/I/L. */
create function beerpong.new_code() returns text
language plpgsql volatile set search_path = '' as $$
declare
  abc constant text := '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
  raw bytea;
  out text;
begin
  loop
    raw := sha256(convert_to(gen_random_uuid()::text, 'UTF8'));
    out := '';
    for i in 0..5 loop
      out := out || substr(abc, 1 + (get_byte(raw, 2 * i) * 256 + get_byte(raw, 2 * i + 1)) % length(abc), 1);
    end loop;
    if not exists (select 1 from beerpong.tournaments where code = out) then return out; end if;
  end loop;
end $$;

create function beerpong.clean(p text, p_max int) returns text
language sql immutable set search_path = '' as
$$ select left(btrim(regexp_replace(coalesce(p, ''), '[[:cntrl:][:space:]]+', ' ', 'g')), p_max) $$;

create function beerpong.clean_players(p jsonb) returns jsonb
language sql immutable set search_path = '' as $$
  select jsonb_build_array(beerpong.clean(p ->> 0, 30), beerpong.clean(p ->> 1, 30))
$$;

create function beerpong.check_state(p jsonb) returns void
language plpgsql immutable set search_path = '' as $$
begin
  if p is null or jsonb_typeof(p) <> 'object' or length(p::text) > 300000 then
    raise exception 'bad_input';
  end if;
end $$;

/** The live tournament, locked for the change that follows. */
create function beerpong.grab(p_code text) returns beerpong.tournaments
language plpgsql volatile set search_path = '' as $$
declare t beerpong.tournaments;
begin
  select * into t from beerpong.tournaments
    where code = upper(p_code) and expires_at > now() for update;
  if not found then raise exception 'not_found'; end if;
  return t;
end $$;

create function beerpong.grab_host(p_code text, p_key text) returns beerpong.tournaments
language plpgsql volatile set search_path = '' as $$
declare t beerpong.tournaments;
begin
  t := beerpong.grab(p_code);
  if t.host_hash <> beerpong.hash(p_key) then raise exception 'bad_key'; end if;
  return t;
end $$;

create function beerpong.owns_team(p_code text, p_team text, p_token text) returns boolean
language sql stable set search_path = '' as $$
  select exists (select 1 from beerpong.teams
    where code = p_code and id = p_team and token_hash = beerpong.hash(p_token))
$$;

create function beerpong.touch(p_code text) returns void
language sql volatile set search_path = '' as
$$ update beerpong.tournaments set rev = rev + 1 where code = p_code $$;

create function beerpong.teams_json(p_code text) returns jsonb
language sql stable set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', name, 'players', players) order by seq), '[]')
  from beerpong.teams where code = p_code
$$;

/** The match as the host last saved it, or null. Ids are unique in a state. */
create function beerpong.find_match(p_state jsonb, p_id text) returns jsonb
language sql immutable set search_path = '' as $$
  select m from (
    select jsonb_array_elements(p_state -> 'groupMatches') m
      where jsonb_typeof(p_state -> 'groupMatches') = 'array'
    union all
    select jsonb_path_query(p_state, 'lax $.bracket.rounds[*][*]')
    union all
    select jsonb_path_query(p_state, 'lax $.bracket.losers[*][*]')
    union all
    select jsonb_path_query(p_state, 'lax $.bracket.third')
    union all
    select jsonb_path_query(p_state, 'lax $.bracket.grandFinal')
  ) x where m ->> 'id' = p_id limit 1
$$;

/** Insert a team; the caller has locked the tournament. */
create function beerpong.add_team(t beerpong.tournaments, p_name text, p_players jsonb) returns jsonb
language plpgsql volatile set search_path = '' as $$
declare
  v_name  text := beerpong.clean(p_name, 40);
  v_id    text := 't' || substr(beerpong.secret(), 1, 16);
  v_token text := beerpong.secret();
begin
  if v_name = '' then raise exception 'bad_input'; end if;
  if (select count(*) from beerpong.teams where code = t.code) >= t.max_teams then
    raise exception 'full';
  end if;
  if exists (select 1 from beerpong.teams where code = t.code and lower(name) = lower(v_name)) then
    raise exception 'name_taken';
  end if;
  insert into beerpong.teams (id, code, name, players, token_hash)
    values (v_id, t.code, v_name, beerpong.clean_players(p_players), beerpong.hash(v_token));
  return jsonb_build_object('team', v_id, 'token', v_token);
end $$;

create function beerpong.change_team(p_code text, p_team text, p_name text, p_players jsonb) returns void
language plpgsql volatile set search_path = '' as $$
declare v_name text := beerpong.clean(p_name, 40);
begin
  if v_name = '' then raise exception 'bad_input'; end if;
  if exists (select 1 from beerpong.teams
      where code = p_code and id <> p_team and lower(name) = lower(v_name)) then
    raise exception 'name_taken';
  end if;
  update beerpong.teams set name = v_name, players = beerpong.clean_players(p_players)
    where code = p_code and id = p_team;
  if not found then raise exception 'not_found'; end if;
  perform beerpong.touch(p_code);
end $$;

create function beerpong.count_creation(p_bucket text, p_limit int) returns void
language plpgsql volatile set search_path = '' as $$
declare v int;
begin
  insert into beerpong.creations values (p_bucket, date_trunc('hour', now()), 1)
    on conflict (bucket, hour) do update set n = beerpong.creations.n + 1
    returning n into v;
  if v > p_limit then raise exception 'rate'; end if;
end $$;

create function beerpong.cleanup() returns void
language sql volatile set search_path = '' as $$
  delete from beerpong.tournaments where expires_at <= now();
  delete from beerpong.creations where hour < now() - interval '2 hours';
$$;

/** Whole number 0-99, anything else is refused. */
create function beerpong.num(p jsonb) returns int
language plpgsql immutable set search_path = '' as $$
begin
  if p is null or jsonb_typeof(p) <> 'number' or p::text !~ '^[0-9]{1,2}$' then
    raise exception 'bad_input';
  end if;
  return p::text::int;
end $$;

create function beerpong.pair(p jsonb) returns jsonb
language sql immutable set search_path = '' as $$
  select case when p is null or p = 'null' then null
    else jsonb_build_array(beerpong.num(p -> 0), beerpong.num(p -> 1)) end
$$;

/* ---------- what the public key may call ---------- */

create function public.bp_create(p_name text, p_max int, p_allow boolean, p_state jsonb, p_teams jsonb)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  t     beerpong.tournaments;
  v_key text := beerpong.secret();
  v_ip  text := nullif(current_setting('request.headers', true), '')::jsonb ->> 'cf-connecting-ip';
  x     jsonb;
begin
  perform beerpong.check_state(p_state);
  if p_max is null or p_max not between 2 and 64 or beerpong.clean(p_name, 40) = ''
     or jsonb_typeof(p_teams) is distinct from 'array' or jsonb_array_length(p_teams) > p_max then
    raise exception 'bad_input';
  end if;
  perform beerpong.cleanup();
  if v_ip is not null then perform beerpong.count_creation(beerpong.hash(v_ip), 10); end if;
  perform beerpong.count_creation('all', 100);

  insert into beerpong.tournaments (code, host_hash, name, max_teams, allow_results, state)
    values (beerpong.new_code(), beerpong.hash(v_key), beerpong.clean(p_name, 40), p_max, coalesce(p_allow, true), p_state)
    returning * into t;
  for x in select * from jsonb_array_elements(p_teams) loop
    perform beerpong.add_team(t, x ->> 'name', x -> 'players');
  end loop;
  return jsonb_build_object('code', t.code, 'key', v_key, 'rev', t.rev, 'state_rev', t.state_rev,
    'teams', beerpong.teams_json(t.code));
end $$;

/** Everything a phone needs. Returns only the revision when nothing changed. */
create function public.bp_get(p_code text, p_rev bigint default 0, p_team text default null, p_token text default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  t    beerpong.tournaments;
  mine boolean;
begin
  select * into t from beerpong.tournaments where code = upper(p_code) and expires_at > now();
  if not found then raise exception 'not_found'; end if;
  if t.rev = p_rev then return jsonb_build_object('rev', t.rev); end if;
  mine := p_team is not null and beerpong.owns_team(t.code, p_team, p_token);
  return jsonb_build_object(
    'rev', t.rev, 'code', t.code, 'name', t.name, 'max', t.max_teams, 'allow', t.allow_results,
    'open', t.open, 'mine', mine, 'state', t.state, 'teams', beerpong.teams_json(t.code),
    'subs', case when mine then (
      select coalesce(jsonb_agg(jsonb_build_object('match', s.match_id, 'team', s.team_id, 'result', s.result)), '[]')
      from beerpong.submissions s where s.code = t.code and s.match_id in
        (select match_id from beerpong.submissions where code = t.code
          and (beerpong.find_match(t.state, match_id) ->> 'a' = p_team
            or beerpong.find_match(t.state, match_id) ->> 'b' = p_team))
    ) else '[]' end);
end $$;

create function public.bp_join(p_code text, p_name text, p_players jsonb)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare t beerpong.tournaments; r jsonb;
begin
  t := beerpong.grab(p_code);
  if not t.open then raise exception 'closed'; end if;
  r := beerpong.add_team(t, p_name, p_players);
  perform beerpong.touch(t.code);
  return r;
end $$;

create function public.bp_edit_team(p_code text, p_team text, p_token text, p_name text, p_players jsonb)
returns void language plpgsql volatile security definer set search_path = '' as $$
declare t beerpong.tournaments;
begin
  t := beerpong.grab(p_code);
  if not beerpong.owns_team(t.code, p_team, p_token) then raise exception 'bad_key'; end if;
  if not t.open then raise exception 'closed'; end if;
  perform beerpong.change_team(t.code, p_team, p_name, p_players);
end $$;

create function public.bp_submit(p_code text, p_team text, p_token text, p_match text, p_result jsonb)
returns void language plpgsql volatile security definer set search_path = '' as $$
declare t beerpong.tournaments; m jsonb;
begin
  t := beerpong.grab(p_code);
  if not beerpong.owns_team(t.code, p_team, p_token) then raise exception 'bad_key'; end if;
  m := beerpong.find_match(t.state, p_match);
  if not t.allow_results or m is null or coalesce((m ->> 'done')::boolean, false)
     or m ->> 'a' is null or m ->> 'b' is null or p_team not in (m ->> 'a', m ->> 'b') then
    raise exception 'closed';
  end if;
  insert into beerpong.submissions values (t.code, p_match, p_team, jsonb_build_object(
      'cupsA', beerpong.num(p_result -> 'cupsA'), 'cupsB', beerpong.num(p_result -> 'cupsB'),
      'blowsA', beerpong.num(p_result -> 'blowsA'), 'blowsB', beerpong.num(p_result -> 'blowsB'),
      'scorersA', beerpong.pair(p_result -> 'scorersA'), 'scorersB', beerpong.pair(p_result -> 'scorersB'),
      'blowersA', beerpong.pair(p_result -> 'blowersA'), 'blowersB', beerpong.pair(p_result -> 'blowersB')))
    on conflict (code, match_id, team_id) do update set result = excluded.result;
  perform beerpong.touch(t.code);
end $$;

/** Host side of bp_get: adds every submission, and the state only if another device saved a newer one. */
create function public.bp_host_get(p_code text, p_key text, p_rev bigint default 0, p_state_rev bigint default 0)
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
    'subs', (select coalesce(jsonb_agg(jsonb_build_object('match', match_id, 'team', team_id, 'result', result)
        order by match_id, team_id), '[]') from beerpong.submissions where code = t.code));
end $$;

create function public.bp_host_push(p_code text, p_key text, p_state_rev bigint, p_force boolean, p_state jsonb,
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
  -- a recorded match, or one that no longer exists, has nothing left to confirm
  delete from beerpong.submissions s where s.code = t.code
    and coalesce((beerpong.find_match(t.state, s.match_id) ->> 'done')::boolean, true);
  return jsonb_build_object('rev', t.rev, 'state_rev', t.state_rev);
end $$;

/** Close registration and return the final list, in one step, so nobody slips in during the draw. */
create function public.bp_host_lock(p_code text, p_key text)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare t beerpong.tournaments;
begin
  t := beerpong.grab_host(p_code, p_key);
  update beerpong.tournaments set open = false, rev = rev + 1 where code = t.code;
  return beerpong.teams_json(t.code);
end $$;

/** Add a team (p_team null) or change one. */
create function public.bp_host_team(p_code text, p_key text, p_team text, p_name text, p_players jsonb)
returns void language plpgsql volatile security definer set search_path = '' as $$
declare t beerpong.tournaments;
begin
  t := beerpong.grab_host(p_code, p_key);
  if p_team is null then
    perform beerpong.add_team(t, p_name, p_players);
    perform beerpong.touch(t.code);
  else
    perform beerpong.change_team(t.code, p_team, p_name, p_players);
  end if;
end $$;

create function public.bp_host_remove(p_code text, p_key text, p_team text)
returns void language plpgsql volatile security definer set search_path = '' as $$
declare t beerpong.tournaments;
begin
  t := beerpong.grab_host(p_code, p_key);
  delete from beerpong.teams where code = t.code and id = p_team;
  perform beerpong.touch(t.code);
end $$;

/* ---------- permissions ---------- */

revoke all on all functions in schema beerpong from public, anon, authenticated;

do $$
declare f regprocedure;
begin
  for f in select p.oid::regprocedure from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname like 'bp\_%'
  loop
    execute format('revoke all on function %s from public, authenticated', f);
    execute format('grant execute on function %s to anon', f);
  end loop;
  -- delete expired tournaments every night even if nobody creates a new one
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    create extension if not exists pg_cron;
    perform cron.schedule('beerpong-cleanup', '17 4 * * *', 'select beerpong.cleanup()');
  end if;
end $$;

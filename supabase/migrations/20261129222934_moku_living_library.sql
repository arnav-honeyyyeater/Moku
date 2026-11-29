alter table public.profiles
  add column presence_audience text not null default 'private' check (presence_audience in ('private','connections','campus')),
  add column share_study_subject boolean not null default false,
  add column share_study_timer boolean not null default false,
  add column status_kind text check (status_kind in ('available','looking','subject','dnd','away')),
  add column status_subject text check (status_subject is null or char_length(status_subject) between 1 and 48),
  add column status_until timestamptz;

create table public.study_tables (
  id uuid primary key,
  owner_id uuid not null references public.profiles(id) on delete cascade,
  title text not null check (char_length(btrim(title)) between 1 and 56),
  subject text not null check (char_length(btrim(subject)) between 1 and 32),
  objective text not null check (char_length(btrim(objective)) between 1 and 80),
  visibility text not null check (visibility in ('campus','connections','invite')),
  capacity smallint not null check (capacity between 2 and 8),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '4 hours'),
  closed_at timestamptz,
  round_id uuid,
  focus_ends_at timestamptz,
  break_ends_at timestamptz,
  check (num_nonnulls(round_id,focus_ends_at,break_ends_at) in (0,3)),
  check (break_ends_at > focus_ends_at)
);
create index study_table_open_idx on public.study_tables(expires_at,created_at desc) where closed_at is null;
create index study_table_owner_idx on public.study_tables(owner_id);

create table public.study_table_members (
  table_id uuid references public.study_tables(id) on delete cascade,
  user_id uuid references public.profiles(id) on delete cascade,
  joined_at timestamptz not null default now(),
  left_at timestamptz,
  primary key (table_id,user_id)
);
create unique index one_joined_table on public.study_table_members(user_id) where left_at is null;
create index study_table_members_user_idx on public.study_table_members(user_id);

create table public.study_table_invites (
  table_id uuid references public.study_tables(id) on delete cascade,
  user_id uuid references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  status text not null default 'pending' check (status in ('pending','accepted','declined')),
  primary key (table_id,user_id)
);
create index study_table_invites_inbox_idx on public.study_table_invites(user_id,created_at desc) where status='pending';
alter table public.study_sessions add column table_id uuid references public.study_tables(id) on delete set null;
create index study_sessions_table_round_idx on public.study_sessions(table_id,start_request_id,user_id) where table_id is not null;

alter table public.study_tables enable row level security;
alter table public.study_table_members enable row level security;
alter table public.study_table_invites enable row level security;
revoke all on public.study_tables,public.study_table_members,public.study_table_invites from public,anon,authenticated;
grant select,insert,update,delete on public.study_tables,public.study_table_members,public.study_table_invites to service_role;

create function moku_private.connected(a uuid,b uuid) returns boolean
language sql stable set search_path='' as $$
  select exists(select from public.follows where follower_id=a and followed_id=b)
     and exists(select from public.follows where follower_id=b and followed_id=a);
$$;

create function moku_private.permits_presence(p public.profiles,viewer uuid) returns boolean
language sql stable set search_path='' as $$
  select p.id=viewer or (not moku_private.is_blocked(p.id,viewer) and
    (p.presence_audience='campus' or (p.presence_audience='connections' and moku_private.connected(p.id,viewer))));
$$;

create function moku_private.presence_json(p public.profiles,viewer uuid) returns jsonb
language sql stable set search_path='' as $$
  select case when moku_private.permits_presence(p,viewer) then (
    select case
      when p.status_kind='dnd' and p.status_until>now() then jsonb_build_object('status','dnd')
      when s.id is not null then jsonb_build_object(
        'status',case s.phase when 'focus' then 'focusing' else 'break' end,
        'subject',case when p.share_study_subject then coalesce(t.subject,u.name,nullif(s.topic,'Focus session')) end,
        'deadlineAt',case when p.share_study_timer then s.deadline_at end,
        'mode',case when p.share_study_timer then s.mode end)
      when p.status_until>now() then jsonb_build_object('status',p.status_kind,
        'subject',case when p.share_study_subject then p.status_subject end)
    end
    from (values(1)) as seed(n)
    left join public.study_sessions s on s.user_id=p.id and s.status='running' and s.deadline_at>now()
    left join public.study_subjects u on u.id=s.subject_id
    left join public.study_tables t on t.id=s.table_id
  ) end;
$$;

create or replace function public.moku_directory(p_actor uuid,p_query text default '') returns jsonb
language sql stable set search_path='' as $$
  select coalesce(jsonb_agg(item order by active desc,overlap desc,sort_name,id),'[]')
  from (
    select jsonb_build_object('profile',moku_private.profile_json(p),'activity',activity.info,
      'sharedInterests',interests.tags,
      'live',case when activity.info->>'status'='focusing' and activity.info->>'deadlineAt' is not null
        then jsonb_build_object('topic',activity.info->'subject','deadlineAt',activity.info->'deadlineAt','mode',activity.info->'mode') end) as item,
      coalesce(activity.info->>'status'='focusing',false) as active, cardinality(interests.tags) as overlap,
      lower(p.display_name) as sort_name,p.id
    from public.profiles p
    join public.profiles own on own.id=p_actor
    cross join lateral (select moku_private.presence_json(p,p_actor) as info) activity
    cross join lateral (select array(select distinct lower(tag) from unnest(p.study_tags || p.interests) tag
      where p.id<>p_actor and lower(tag) in (select lower(u) from unnest(own.study_tags || own.interests) u) order by 1 limit 6) as tags) interests
    where (p.directory_visible or p.id=p_actor) and not moku_private.quiet_for(p_actor,p.id)
      and (p_query='' or strpos(p.username,lower(p_query))>0 or strpos(lower(p.display_name),lower(p_query))>0
        or exists(select from unnest(p.study_tags || p.interests) tag where strpos(lower(tag),lower(p_query))>0))
    order by active desc,overlap desc,sort_name,p.id limit 48
  ) people;
$$;

create function public.moku_presence(p_actor uuid,p_audience text default null,p_subject boolean default null,
  p_timer boolean default null,p_kind text default null,p_topic text default null)
returns jsonb language plpgsql set search_path='' as $$
declare p public.profiles%rowtype;
begin
  if p_audience is null then
    select * into p from public.profiles where id=p_actor;
  else
    update public.profiles set presence_audience=p_audience,share_study_subject=p_subject,
      share_study_timer=p_timer,status_kind=p_kind,status_subject=case when p_kind='subject' then p_topic end,
      status_until=case when p_kind is not null then clock_timestamp()+interval '45 minutes' end
    where id=p_actor returning * into p;
    begin perform realtime.send('{}'::jsonb,'study:changed','moku:discover',true);
    exception when others then raise warning 'Could not publish presence change: %', sqlstate; end;
  end if;
  return jsonb_build_object('audience',p.presence_audience,'shareSubject',p.share_study_subject,'shareTimer',p.share_study_timer,
    'kind',case when p.status_until>now() then p.status_kind end,
    'subject',case when p.status_until>now() then p.status_subject end,
    'expiresAt',case when p.status_until>now() then p.status_until end);
end;
$$;

create function moku_private.table_access(t public.study_tables,actor uuid) returns boolean
language sql stable set search_path='' as $$
  select t.closed_at is null and t.expires_at>now() and not moku_private.is_blocked(actor,t.owner_id) and (
    t.owner_id=actor or t.visibility='campus' or
    (t.visibility='connections' and moku_private.connected(actor,t.owner_id)) or
    exists(select from public.study_table_members m where m.table_id=t.id and m.user_id=actor and m.left_at is null) or
    exists(select from public.study_table_invites i where i.table_id=t.id and i.user_id=actor and i.status='pending')
  );
$$;

create function moku_private.table_json(t public.study_tables,actor uuid) returns jsonb
language sql stable set search_path='' as $$
  select jsonb_build_object('id',t.id,'title',t.title,'subject',t.subject,'objective',t.objective,
    'visibility',t.visibility,'capacity',t.capacity,'host',moku_private.profile_json(host),
    'isHost',t.owner_id=actor,'joined',mine.joined,
    'invited',exists(select from public.study_table_invites i where i.table_id=t.id and i.user_id=actor and i.status='pending'),
    'seats',(select count(*) from public.study_table_members m where m.table_id=t.id and m.left_at is null),
    'phase',case when t.focus_ends_at>now() then 'focus' when t.break_ends_at>now() then 'break' else 'waiting' end,
    'deadlineAt',case when t.focus_ends_at>now() then t.focus_ends_at when t.break_ends_at>now() then t.break_ends_at end,
    'lastRound',t.round_id,
    'mySeconds',coalesce((select sum(split_part(s.mode,'/',1)::int * 60)
      from public.study_sessions s where s.user_id=actor and s.table_id=t.id and s.focus_completed_at is not null),0),
    'members',case when mine.joined then coalesce((select jsonb_agg(jsonb_build_object(
      'profile',moku_private.profile_json(member),'activity',moku_private.presence_json(member,actor))
      order by m.joined_at,member.id) from public.study_table_members m
      join public.profiles member on member.id=m.user_id
      where m.table_id=t.id and m.left_at is null and not moku_private.is_blocked(actor,m.user_id)),'[]') else '[]'::jsonb end)
  from public.profiles host
  cross join lateral (select exists(select from public.study_table_members m where m.table_id=t.id and m.user_id=actor and m.left_at is null) as joined) mine
  where host.id=t.owner_id;
$$;

create function public.moku_library(p_actor uuid,p_table uuid default null) returns jsonb
language sql stable set search_path='' as $$
  select jsonb_build_object('serverNow',clock_timestamp(),
    'table',(select moku_private.table_json(t,p_actor) from public.study_tables t where t.id=p_table and moku_private.table_access(t,p_actor)),
    'activeId',(select m.table_id from public.study_table_members m join public.study_tables t on t.id=m.table_id
      where m.user_id=p_actor and m.left_at is null and moku_private.table_access(t,p_actor)),
    'tables',coalesce((select jsonb_agg(moku_private.table_json(t,p_actor) order by t.created_at desc) from (
      select t.* from public.study_tables t where moku_private.table_access(t,p_actor) order by t.created_at desc limit 36
    ) t),'[]'),
    'communities',coalesce((select jsonb_agg(to_jsonb(c) order by c.posts desc,c.subject) from (
      select lower(tag) as subject,count(*) as posts from public.posts p cross join lateral unnest(p.subject_tags) tag
      where p.created_at>now()-interval '90 days' and not moku_private.quiet_for(p_actor,p.author_id)
      group by lower(tag) order by posts desc,subject limit 12
    ) c),'[]'));
$$;

create function moku_private.table_changed(p_table uuid,p_actor uuid) returns void
language plpgsql set search_path='' as $$
declare peer uuid;
begin
  begin
    for peer in select user_id from public.study_table_members where table_id=p_table and left_at is null
      union select p_actor
    loop perform realtime.send('{}'::jsonb,'table:changed','moku:user:'||peer::text,true); end loop;
    if exists(select from public.study_tables where id=p_table and visibility='campus') then
      perform realtime.send('{}'::jsonb,'library:changed','moku:discover',true);
    end if;
  exception when others then raise warning 'Could not publish study table change: %',sqlstate; end;
end;
$$;

create function public.moku_table_action(p_actor uuid,p_action text,p_table uuid default null,p_args jsonb default '{}')
returns jsonb language plpgsql set search_path='' as $$
declare
  t public.study_tables%rowtype;
  s public.study_sessions%rowtype;
  v_now timestamptz;
  v_mode text;
  v_user uuid;
  v_round uuid;
  result jsonb := '{}';
begin
  if p_action='create' then
    perform 1 from public.profiles where id=p_actor for update;
    select * into t from public.study_tables where id=p_table and owner_id=p_actor;
    if found then return jsonb_build_object('table',moku_private.table_json(t,p_actor)); end if;
    update public.study_table_members m set left_at=clock_timestamp()
      where m.user_id=p_actor and m.left_at is null and exists(select from public.study_tables old
        where old.id=m.table_id and (old.closed_at is not null or old.expires_at<=now()));
    if exists(select from public.study_table_members where user_id=p_actor and left_at is null) then
      return '{"code":"ALREADY_JOINED"}';
    end if;
    insert into public.study_tables(id,owner_id,title,subject,objective,visibility,capacity)
      values(p_table,p_actor,p_args->>'title',lower(p_args->>'subject'),p_args->>'objective',p_args->>'visibility',(p_args->>'capacity')::smallint)
      returning * into t;
    insert into public.study_table_members(table_id,user_id) values(t.id,p_actor);
    perform moku_private.table_changed(t.id,p_actor);
    return jsonb_build_object('table',moku_private.table_json(t,p_actor));
  end if;

  select * into t from public.study_tables where id=p_table for update;
  if not found or t.closed_at is not null or t.expires_at<=now() then raise no_data_found; end if;
  if p_action<>'leave' and not moku_private.table_access(t,p_actor) then raise no_data_found; end if;
  v_now := clock_timestamp();
  case p_action
    when 'join' then
      perform 1 from public.profiles where id=p_actor for update;
      if exists(select from public.study_table_members where table_id=t.id and user_id=p_actor and left_at is null) then
        return jsonb_build_object('table',moku_private.table_json(t,p_actor));
      end if;
      if t.break_ends_at>v_now then return '{"code":"ROUND_IN_PROGRESS"}'; end if;
      if (select count(*) from public.study_table_members where table_id=t.id and left_at is null)>=t.capacity then
        return '{"code":"TABLE_FULL"}';
      end if;
      if exists(select from public.study_table_members m where m.table_id=t.id and m.left_at is null and moku_private.is_blocked(p_actor,m.user_id)) then
        raise insufficient_privilege;
      end if;
      update public.study_table_members m set left_at=v_now where m.user_id=p_actor and m.left_at is null
        and exists(select from public.study_tables old where old.id=m.table_id and (old.closed_at is not null or old.expires_at<=v_now));
      if exists(select from public.study_table_members where user_id=p_actor and left_at is null) then
        return '{"code":"ALREADY_JOINED"}';
      end if;
      insert into public.study_table_members(table_id,user_id) values(t.id,p_actor)
        on conflict (table_id,user_id) do update set left_at=null,joined_at=v_now;
      update public.study_table_invites set status='accepted' where table_id=t.id and user_id=p_actor and status='pending';
    when 'leave' then
      if not exists(select from public.study_table_members where table_id=t.id and user_id=p_actor and left_at is null) then
        raise no_data_found;
      end if;
      for s in select * from public.study_sessions where table_id=t.id and status in ('running','paused')
        and (user_id=p_actor or t.owner_id=p_actor) order by user_id for update
      loop
        perform moku_private.advance_study(s.id,v_now);
        update public.study_sessions set status=case when phase='focus' then 'cancelled' else 'finished' end,
          deadline_at=null,paused_remaining=null,revision=revision+1 where id=s.id and status in ('running','paused');
      end loop;
      perform moku_private.table_changed(t.id,p_actor);
      update public.study_table_members set left_at=v_now
        where table_id=t.id and left_at is null and (user_id=p_actor or t.owner_id=p_actor);
      if t.owner_id=p_actor then update public.study_tables set closed_at=v_now where id=t.id; end if;
      return jsonb_build_object('left',true);
    when 'start' then
      if t.owner_id<>p_actor then raise insufficient_privilege; end if;
      v_round := (p_args->>'requestId')::uuid;
      v_mode := p_args->>'mode';
      if v_round is null or not moku_private.valid_mode(v_mode) then raise invalid_parameter_value; end if;
      if t.round_id=v_round or exists(select from public.study_sessions where table_id=t.id and start_request_id=v_round) then
        return jsonb_build_object('table',moku_private.table_json(t,p_actor));
      end if;
      if t.break_ends_at>v_now then return '{"code":"ROUND_IN_PROGRESS"}'; end if;
      if (select count(*) from public.study_table_members where table_id=t.id and left_at is null)<2 then
        return '{"code":"NEED_PARTNER"}';
      end if;
      if exists(select from public.study_table_members a join public.study_table_members b on a.table_id=b.table_id and a.user_id<b.user_id
        where a.table_id=t.id and a.left_at is null and b.left_at is null and moku_private.is_blocked(a.user_id,b.user_id)) then
        return '{"code":"ROOM_RESTRICTED"}';
      end if;
      perform 1 from public.profiles p join public.study_table_members m on m.user_id=p.id
        where m.table_id=t.id and m.left_at is null order by p.id for update of p;
      v_now := clock_timestamp();
      for s in select q.* from public.study_sessions q join public.study_table_members m on q.user_id=m.user_id
        where m.table_id=t.id and m.left_at is null and q.status in ('running','paused') order by q.user_id for update of q
      loop
        perform moku_private.advance_study(s.id,v_now);
        if exists(select from public.study_sessions where id=s.id and status in ('running','paused')) then
          return '{"code":"ACTIVE_TIMER"}';
        end if;
      end loop;
      update public.study_tables set round_id=v_round,focus_ends_at=v_now+make_interval(mins=>split_part(v_mode,'/',1)::int),
        break_ends_at=v_now+make_interval(mins=>split_part(v_mode,'/',1)::int+split_part(v_mode,'/',2)::int),
        expires_at=greatest(expires_at,v_now+interval '4 hours') where id=t.id returning * into t;
      insert into public.study_sessions(table_id,user_id,start_request_id,mode,topic,deadline_at,created_at)
        select t.id,user_id,v_round,v_mode,t.objective,t.focus_ends_at,v_now from public.study_table_members where table_id=t.id and left_at is null;
      for v_user in select user_id from public.study_table_members where table_id=t.id and left_at is null loop
        perform moku_private.notify_member(v_user,p_actor,'session','table-round:'||v_round,'/library?table='||t.id);
      end loop;
    when 'invite' then
      if t.owner_id<>p_actor then raise insufficient_privilege; end if;
      select id into v_user from public.profiles where username=p_args->>'username';
      if not found or not moku_private.connected(p_actor,v_user) or moku_private.quiet_for(v_user,p_actor) then
        raise insufficient_privilege;
      end if;
      if not exists(select from public.study_table_members where table_id=t.id and user_id=v_user and left_at is null) then
        insert into public.study_table_invites(table_id,user_id) values(t.id,v_user) on conflict (table_id,user_id) do nothing;
        if found then perform moku_private.notify_member(v_user,p_actor,'invitation','table-invite:'||t.id,'/library?table='||t.id); end if;
        begin perform realtime.send('{}'::jsonb,'table:changed','moku:user:'||v_user::text,true);
        exception when others then raise warning 'Could not publish invitation: %',sqlstate; end;
      end if;
      result := jsonb_build_object('recipient',p_args->>'username');
    when 'decline' then
      update public.study_table_invites set status='declined' where table_id=t.id and user_id=p_actor and status='pending';
      if not found then raise no_data_found; end if;
      perform moku_private.table_changed(t.id,p_actor);
      return jsonb_build_object('declined',true);
    else raise invalid_parameter_value;
  end case;
  perform moku_private.table_changed(t.id,p_actor);
  return result||jsonb_build_object('table',moku_private.table_json(t,p_actor));
end;
$$;

-- Presence sends a connection count inside a joined table. Its untrusted metadata
-- never grants membership, determines a study phase, or supplies a profile name.
create function public.moku_can_track_table(topic text) returns boolean
language sql stable security definer set search_path='' as $$
  select (select auth.uid()) is not null
    and coalesce((select auth.jwt())->>'is_anonymous','false')='false'
    and exists(select from public.study_table_members m join public.study_tables t on t.id=m.table_id
      where m.user_id=(select auth.uid()) and m.left_at is null and t.closed_at is null and t.expires_at>now()
        and t.id::text=substring(topic from 12) and topic like 'moku:table:%'
        and not exists(select from public.study_table_members other
          where other.table_id=t.id and other.left_at is null and moku_private.is_blocked(m.user_id,other.user_id)));
$$;
revoke all on function public.moku_can_track_table(text) from public,anon;
grant execute on function public.moku_can_track_table(text) to authenticated;
create policy moku_table_presence_read on realtime.messages for select to authenticated
  using(extension='presence' and public.moku_can_track_table((select realtime.topic())));
create policy moku_table_presence_write on realtime.messages for insert to authenticated
  with check(extension='presence' and public.moku_can_track_table((select realtime.topic())));

revoke all on function public.moku_presence(uuid,text,boolean,boolean,text,text),public.moku_library(uuid,uuid),
  public.moku_table_action(uuid,text,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.moku_presence(uuid,text,boolean,boolean,text,text),public.moku_library(uuid,uuid),
  public.moku_table_action(uuid,text,uuid,jsonb) to service_role;
revoke all on all functions in schema moku_private from public,anon,authenticated;
grant execute on all functions in schema moku_private to service_role;

create or replace function moku_private.session_json(s public.study_sessions)
returns jsonb language sql stable set search_path = '' as $$
  select case when s.id is null then null else jsonb_build_object(
    'id', s.id, 'mode', s.mode, 'topic', s.topic, 'phase', s.phase, 'status', s.status,
    'deadlineAt', s.deadline_at,
    'remainingMs', ceil(extract(epoch from s.paused_remaining) * 1000)::integer,
    'revision', s.revision, 'subjectId', s.subject_id, 'taskId', s.task_id, 'tableId', s.table_id
  ) end;
$$;

create or replace function public.moku_study_command(
  p_actor uuid, p_action text, p_session uuid default null, p_revision integer default null,
  p_mode text default null, p_topic text default null, p_request uuid default null
)
returns jsonb language plpgsql set search_path = '' as $$
declare
  s public.study_sessions%rowtype;
  v_now timestamptz;
  v_has_session boolean;
  v_conflict boolean := false;
begin
  perform 1 from public.profiles where id = p_actor for update;
  if not found then raise no_data_found; end if;

  select * into s from public.study_sessions
    where user_id = p_actor and status in ('running', 'paused') for update;
  v_has_session := found;
  v_now := clock_timestamp();
  if v_has_session and s.status = 'running' and s.deadline_at <= v_now then
    perform moku_private.advance_study(s.id, v_now);
    select * into s from public.study_sessions where id = s.id;
    v_has_session := s.status in ('running', 'paused');
  end if;

  if p_action = 'start' then
    if not moku_private.valid_mode(p_mode) or p_request is null or p_topic is null then
      raise invalid_parameter_value;
    end if;
    if exists (select 1 from public.study_sessions where user_id = p_actor and start_request_id = p_request) then
      return public.moku_study_state(p_actor);
    end if;
    if v_has_session then
      v_conflict := true;
    else
      insert into public.study_sessions(user_id, start_request_id, mode, topic, deadline_at, created_at)
      values (p_actor, p_request, p_mode, p_topic,
        v_now + make_interval(mins => split_part(p_mode,'/',1)::int), v_now);
    end if;
  elsif p_action not in ('pause', 'resume', 'end') or p_action is null then
    raise invalid_parameter_value;
  elsif not v_has_session or s.id is distinct from p_session or s.revision is distinct from p_revision then
    v_conflict := true;
  elsif s.table_id is not null then
    raise insufficient_privilege;
  elsif p_action = 'pause' and s.status = 'running' then
    update public.study_sessions
    set status = 'paused', paused_remaining = s.deadline_at - v_now, deadline_at = null, revision = s.revision + 1
    where id = s.id;
  elsif p_action = 'resume' and s.status = 'paused' then
    update public.study_sessions
    set status = 'running', deadline_at = v_now + s.paused_remaining, paused_remaining = null, revision = s.revision + 1
    where id = s.id;
  elsif p_action = 'end' then
    update public.study_sessions
    set status = case when s.phase = 'focus' then 'cancelled' else 'finished' end,
        deadline_at = null, paused_remaining = null, revision = s.revision + 1
    where id = s.id;
  else
    v_conflict := true;
  end if;
  return public.moku_study_state(p_actor) || jsonb_build_object('conflict', v_conflict);
end;
$$;

create or replace function public.moku_workspace_stats(p_actor uuid,p_start date,p_end date) returns jsonb
language sql stable set search_path = '' as $$
  with completed as (
    select s.*,split_part(s.mode,'/',1)::int * 60 as seconds from public.study_sessions s
    where s.user_id=p_actor and s.focus_completed_at is not null and s.focus_ist_date between p_start and p_end
  ), daily as (
    select focus_ist_date as date,sum(seconds) as seconds,count(*) as sessions from completed group by focus_ist_date
  ), subjects as (
    select c.subject_id,s.name,sum(c.seconds) as seconds,count(*) as sessions
    from completed c left join public.study_subjects s on s.id=c.subject_id and s.user_id=p_actor group by c.subject_id,s.name
  )
  select jsonb_build_object(
    'days',coalesce((select jsonb_agg(to_jsonb(d) order by d.date) from daily d),'[]'),
    'distribution',coalesce((select jsonb_agg(to_jsonb(s) order by s.seconds desc) from subjects s),'[]'),
    'recent',coalesce((select jsonb_agg(jsonb_build_object('id',r.id,'date',r.focus_ist_date,'topic',r.topic,'seconds',r.seconds,'subjectId',r.subject_id,'taskId',r.task_id,'reflection',r.reflection) order by r.focus_completed_at desc)
      from (select * from completed order by focus_completed_at desc,id desc limit 20) r),'[]'),
    'lifetimeSessions',(select count(*) from public.study_sessions where user_id=p_actor and focus_completed_at is not null),
    'completedTasks',(select count(*) from public.study_tasks where user_id=p_actor and completed_at is not null),
    'focusing',coalesce((select jsonb_agg(moku_private.profile_json(p)) from public.follows f join public.profiles p on p.id=f.followed_id
      join public.study_sessions s on s.user_id=p.id and s.status='running' and s.phase='focus' and s.deadline_at>now()
      where f.follower_id=p_actor and p.directory_visible and not moku_private.quiet_for(p_actor,p.id)
        and (moku_private.presence_json(p,p_actor)->>'status')='focusing'),'[]')
  );
$$;

create or replace function moku_private.study_changed()
returns trigger language plpgsql set search_path='' as $$
begin
  begin
    perform realtime.send('{}'::jsonb,'study:changed','moku:user:'||new.user_id::text,true);
    if exists(select from public.profiles p where p.id=new.user_id and p.directory_visible and p.presence_audience='campus'
      and not coalesce(p.status_kind='dnd' and p.status_until>now(),false)) then
      perform realtime.send('{}'::jsonb,'study:changed','moku:discover',true);
    end if;
  exception when others then raise warning 'Could not publish study transition: %', sqlstate; end;
  return new;
end;
$$;

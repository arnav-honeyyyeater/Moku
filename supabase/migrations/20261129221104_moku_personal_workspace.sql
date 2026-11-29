create table public.study_subjects (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 48),
  objective text not null default '' check (char_length(objective) <= 200),
  color text not null default 'sage' check (color in ('sage','amber','slate','berry')),
  created_at timestamptz not null default now(),
  unique (id,user_id)
);
create unique index study_subjects_name_idx on public.study_subjects(user_id,lower(name));

create table public.study_tasks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  subject_id uuid,
  title text not null check (char_length(btrim(title)) between 1 and 100),
  due_on date,
  priority text not null default 'normal' check (priority in ('low','normal','high')),
  position bigint not null default (extract(epoch from now()) * 1000)::bigint,
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  unique (id,user_id),
  foreign key (subject_id,user_id) references public.study_subjects(id,user_id) on delete set null (subject_id)
);
create index study_tasks_order_idx on public.study_tasks(user_id,position,created_at,id);
create index study_tasks_due_idx on public.study_tasks(due_on,user_id) where completed_at is null;
create index study_tasks_subject_idx on public.study_tasks(subject_id) where subject_id is not null;

create table public.bookshelf_entries (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  subject_id uuid,
  kind text not null check (kind in ('note','link','document','answer')),
  title text not null check (char_length(btrim(title)) between 1 and 120),
  body text not null default '' check (char_length(body) <= 4000),
  link text check (link is null or (link ~ '^https?://' and char_length(link) <= 2048)),
  file_path text unique,
  file_name text check (char_length(file_name) <= 140),
  answer_id uuid references public.post_comments(id) on delete cascade,
  updated_at timestamptz not null default now(),
  unique(user_id,answer_id),
  check ((kind='link') = (link is not null) and (kind='document') = (file_path is not null) and (kind='answer') = (answer_id is not null)),
  foreign key (subject_id,user_id) references public.study_subjects(id,user_id) on delete set null (subject_id)
);
create index bookshelf_entries_recent_idx on public.bookshelf_entries(user_id,updated_at desc,id);
create index bookshelf_entries_answer_idx on public.bookshelf_entries(answer_id) where answer_id is not null;
create index bookshelf_entries_subject_idx on public.bookshelf_entries(subject_id) where subject_id is not null;

create table public.study_goals (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  daily_minutes smallint not null default 25 check (daily_minutes between 5 and 600),
  weekly_minutes smallint not null default 150 check (weekly_minutes between 5 and 4200),
  desk_item text not null default 'notebook' check (desk_item in ('notebook','seedling','fern','lamp'))
);

create table public.study_reflections (
  user_id uuid references public.profiles(id) on delete cascade,
  week_of date check (extract(isodow from week_of)=1),
  body text not null check (char_length(btrim(body)) between 1 and 1600),
  updated_at timestamptz not null default now(),
  primary key(user_id,week_of)
);

do $$
declare name text;
begin
  foreach name in array array['study_subjects','study_tasks','bookshelf_entries','study_goals','study_reflections'] loop
    execute format('alter table public.%I enable row level security',name);
    execute format('revoke all on public.%I from public,anon,authenticated',name);
    execute format('grant select,insert,update,delete on public.%I to service_role',name);
  end loop;
end $$;

create function moku_private.valid_mode(mode text) returns boolean language sql immutable set search_path = '' as $$
  select case when mode ~ '^[1-9][0-9]{0,2}/[1-9][0-9]?$' then split_part(mode,'/',1)::int between 5 and 120 and split_part(mode,'/',2)::int between 1 and 30 else false end;
$$;

alter table public.study_sessions
  drop constraint study_sessions_mode_check,
  add constraint study_sessions_mode_check check (moku_private.valid_mode(mode)),
  add column subject_id uuid,
  add column task_id uuid,
  add column reflection text check (char_length(reflection) <= 1000),
  add foreign key (subject_id,user_id) references public.study_subjects(id,user_id) on delete set null (subject_id),
  add foreign key (task_id,user_id) references public.study_tasks(id,user_id) on delete set null (task_id);
create index study_session_subject_idx on public.study_sessions(subject_id) where subject_id is not null;
create index study_session_task_idx on public.study_sessions(task_id) where task_id is not null;

create function public.moku_start_workspace(p_actor uuid,p_request uuid,p_mode text,p_topic text,p_subject uuid default null,p_task uuid default null)
returns jsonb language plpgsql set search_path = '' as $$
declare task_subject uuid; result jsonb;
begin
  perform 1 from public.profiles where id=p_actor for update;
  if not found then raise no_data_found; end if;
  if exists(select from public.study_sessions where user_id=p_actor and start_request_id=p_request) then return public.moku_study_state(p_actor); end if;
  if p_task is not null then
    select subject_id into task_subject from public.study_tasks where id=p_task and user_id=p_actor and completed_at is null;
    if not found then raise no_data_found; end if;
    if p_subject is not null and task_subject is not null and p_subject<>task_subject then raise invalid_parameter_value; end if;
  end if;
  p_subject := coalesce(task_subject,p_subject);
  if p_subject is not null and not exists(select from public.study_subjects where id=p_subject and user_id=p_actor) then raise no_data_found; end if;
  result := public.moku_study_command(p_actor,'start',null,null,p_mode,p_topic,p_request);
  if coalesce((result->>'conflict')::boolean,false) then return result; end if;
  update public.study_sessions set subject_id=p_subject,task_id=p_task,revision=revision+1 where user_id=p_actor and start_request_id=p_request;
  return public.moku_study_state(p_actor) || '{"conflict":false}'::jsonb;
end $$;

create function public.moku_reorder_tasks(p_actor uuid,p_ids uuid[]) returns void language plpgsql set search_path = '' as $$
begin
  perform 1 from public.profiles where id=p_actor for update;
  if cardinality(p_ids) is null or cardinality(p_ids)>100 or cardinality(p_ids)<>(select count(distinct id) from public.study_tasks where user_id=p_actor and id=any(p_ids)) then
    raise invalid_parameter_value;
  end if;
  update public.study_tasks task set position=item.ordinal from unnest(p_ids) with ordinality item(id,ordinal) where task.id=item.id and task.user_id=p_actor;
end $$;

create function public.moku_workspace_stats(p_actor uuid,p_start date,p_end date) returns jsonb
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
      where f.follower_id=p_actor and p.directory_visible and not moku_private.is_blocked(p_actor,p.id)),'[]')
  );
$$;

create function moku_private.notify_deadlines() returns void language plpgsql set search_path = '' as $$
declare t record; today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  for t in select id,user_id,due_on from public.study_tasks where completed_at is null and due_on between today and today+1
    and not exists(select from public.notifications where user_id=study_tasks.user_id and event_key='due:'||study_tasks.id||':'||study_tasks.due_on)
    order by due_on,id limit 500
  loop
    perform moku_private.notify_member(t.user_id,null,'deadline','due:'||t.id||':'||t.due_on,'/desk#task-'||t.id);
  end loop;
end $$;
select cron.schedule('moku-deadline-notices','*/20 * * * *','select moku_private.notify_deadlines()');

revoke all on all functions in schema moku_private from public,anon,authenticated;
grant execute on all functions in schema moku_private to service_role;
revoke all on function public.moku_start_workspace(uuid,uuid,text,text,uuid,uuid),public.moku_reorder_tasks(uuid,uuid[]),public.moku_workspace_stats(uuid,date,date) from public,anon,authenticated;
grant execute on function public.moku_start_workspace(uuid,uuid,text,text,uuid,uuid),public.moku_reorder_tasks(uuid,uuid[]),public.moku_workspace_stats(uuid,date,date) to service_role;

create or replace function moku_private.study_seconds(p_user uuid, p_day date)
returns integer language sql stable set search_path = '' as $$
  select coalesce(sum(split_part(s.mode,'/',1)::int * 60), 0)::integer
    from public.study_sessions s
    where s.user_id = p_user and s.focus_ist_date = p_day and s.focus_completed_at is not null;
$$;

create or replace function moku_private.session_json(s public.study_sessions)
returns jsonb language sql stable set search_path = '' as $$
  select case when s.id is null then null else jsonb_build_object(
    'id', s.id, 'mode', s.mode, 'topic', s.topic, 'phase', s.phase, 'status', s.status,
    'deadlineAt', s.deadline_at,
    'remainingMs', ceil(extract(epoch from s.paused_remaining) * 1000)::integer,
    'revision', s.revision, 'subjectId', s.subject_id, 'taskId', s.task_id
  ) end;
$$;

create or replace function moku_private.advance_study(p_id uuid, p_now timestamptz)
returns void language plpgsql set search_path = '' as $$
declare
  s public.study_sessions%rowtype;
  v_break_deadline timestamptz;
begin
  select * into s from public.study_sessions where id = p_id for update;
  if not found or s.status <> 'running' or s.deadline_at > p_now then return; end if;

  if s.phase = 'focus' then
    v_break_deadline := s.deadline_at + make_interval(mins => split_part(s.mode,'/',2)::int);
    update public.study_sessions
    set focus_completed_at = s.deadline_at, phase = 'break',
        status = case when v_break_deadline <= p_now then 'finished' else 'running' end,
        deadline_at = case when v_break_deadline > p_now then v_break_deadline end,
        revision = s.revision + 1
    where id = s.id;
  else
    update public.study_sessions
    set status = 'finished', deadline_at = null, revision = s.revision + 1
    where id = s.id;
  end if;
end;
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

create or replace function public.moku_study_card(p_actor uuid, p_label text default null)
returns jsonb language plpgsql set search_path = '' as $$
declare
  s public.study_sessions%rowtype;
  p public.posts%rowtype;
  v_now timestamptz;
  v_day date;
  v_seconds integer;
  v_count integer;
begin
  perform 1 from public.profiles where id = p_actor for update;
  if not found then raise no_data_found; end if;
  select * into s from public.study_sessions
    where user_id = p_actor and status = 'running' for update;
  v_now := clock_timestamp();
  if s.deadline_at <= v_now then perform moku_private.advance_study(s.id, v_now); end if;
  v_day := (v_now at time zone 'Asia/Kolkata')::date;
  select count(*), coalesce(sum(split_part(mode,'/',1)::int * 60), 0)
    into v_count, v_seconds from public.study_sessions
    where user_id = p_actor and focus_ist_date = v_day and focus_completed_at is not null;
  if v_count = 0 then return null; end if;
  insert into public.posts(author_id, kind, ist_date, study_seconds, study_session_count, study_label)
  values (p_actor, 'study_card', v_day, v_seconds, v_count, nullif(btrim(p_label), ''))
  on conflict (author_id, ist_date) where kind = 'study_card'
  do update set study_seconds = excluded.study_seconds, study_session_count = excluded.study_session_count,
    study_label = case when p_label is null then posts.study_label else excluded.study_label end
  returning * into p;
  return moku_private.post_json(p, p_actor);
end;
$$;

create or replace function public.moku_notes()
returns jsonb language sql stable set search_path = '' as $$
  with today as (select (now() at time zone 'Asia/Kolkata')::date as ist_date),
  completed as (
    select s.user_id, sum(split_part(s.mode,'/',1)::int * 60) as seconds,
      max(s.focus_completed_at) as last_session
    from public.study_sessions s cross join today
    where s.focus_ist_date = today.ist_date and s.focus_completed_at is not null
    group by s.user_id
  )
  select coalesce(jsonb_agg(result.item order by result.created_at desc, result.id), '[]'::jsonb)
  from (
    select p.id, greatest(n.created_at, c.last_session) as created_at, jsonb_build_object(
      'id', p.id, 'author', moku_private.profile_json(p), 'text', n.body,
      'todaySeconds', coalesce(c.seconds, 0), 'createdAt', coalesce(n.created_at, c.last_session),
      'expiresAt', coalesce(n.expires_at, ((today.ist_date + 1)::timestamp at time zone 'Asia/Kolkata')),
      'hasNote', n.user_id is not null
    ) as item
    from public.profiles p cross join today
    left join public.notes n on n.user_id = p.id and n.expires_at > now()
    left join completed c on c.user_id = p.id
    where n.user_id is not null or c.user_id is not null
    order by created_at desc, p.id limit 60
  ) result;
$$;

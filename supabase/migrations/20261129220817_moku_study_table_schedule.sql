alter table public.study_tables add column scheduled_at timestamptz;
create index study_tables_scheduled_idx on public.study_tables(scheduled_at)
  where scheduled_at is not null and closed_at is null;

create or replace function moku_private.table_json(t public.study_tables,actor uuid) returns jsonb
language sql stable set search_path='' as $$
  select jsonb_build_object('id',t.id,'title',t.title,'subject',t.subject,'objective',t.objective,
    'visibility',t.visibility,'scheduledAt',t.scheduled_at,'capacity',t.capacity,'host',moku_private.profile_json(host),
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

create or replace function public.moku_library(p_actor uuid,p_table uuid default null) returns jsonb
language sql stable set search_path='' as $$
  select jsonb_build_object('serverNow',clock_timestamp(),
    'table',(select moku_private.table_json(t,p_actor) from public.study_tables t where t.id=p_table and moku_private.table_access(t,p_actor)),
    'activeId',(select m.table_id from public.study_table_members m join public.study_tables t on t.id=m.table_id
      where m.user_id=p_actor and m.left_at is null and t.closed_at is null and t.expires_at>now()),
    'tables',coalesce((select jsonb_agg(moku_private.table_json(t,p_actor) order by t.created_at desc) from (
      select t.* from public.study_tables t where moku_private.table_access(t,p_actor) order by t.created_at desc limit 36
    ) t),'[]'),
    'communities',coalesce((select jsonb_agg(to_jsonb(c) order by c.posts desc,c.subject) from (
      select lower(tag) as subject,count(*) as posts from public.posts p cross join lateral unnest(p.subject_tags) tag
      where p.created_at>now()-interval '90 days' and not moku_private.quiet_for(p_actor,p.author_id)
      group by lower(tag) order by posts desc,subject limit 12
    ) c),'[]'));
$$;

create or replace function public.moku_table_action(p_actor uuid,p_action text,p_table uuid default null,p_args jsonb default '{}')
returns jsonb language plpgsql set search_path='' as $$
declare
  t public.study_tables%rowtype;
  s public.study_sessions%rowtype;
  v_now timestamptz;
  v_mode text;
  v_user uuid;
  v_schedule timestamptz;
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
    v_schedule := (p_args->>'scheduledAt')::timestamptz;
    if v_schedule is not null and (v_schedule<=clock_timestamp() or v_schedule>clock_timestamp()+interval '7 days') then
      return '{"code":"INVALID_SCHEDULE"}';
    end if;
    insert into public.study_tables(id,owner_id,title,subject,objective,visibility,capacity,scheduled_at,expires_at)
      values(p_table,p_actor,p_args->>'title',lower(p_args->>'subject'),p_args->>'objective',p_args->>'visibility',(p_args->>'capacity')::smallint,
        v_schedule,greatest(clock_timestamp(),v_schedule)+interval '4 hours')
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
      if t.round_id is null and t.scheduled_at>v_now+interval '5 minutes' then return '{"code":"ROUND_SCHEDULED"}'; end if;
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
      insert into public.study_sessions(table_id,user_id,start_request_id,mode,topic,deadline_at,created_at,subject_id)
        select t.id,m.user_id,v_round,v_mode,t.objective,t.focus_ends_at,v_now,su.id
        from public.study_table_members m
        left join lateral(select id from public.study_subjects
          where user_id=m.user_id and lower(name)=t.subject order by id limit 1) su on true
        where m.table_id=t.id and m.left_at is null;
      for v_user in select user_id from public.study_table_members where table_id=t.id and left_at is null loop
        perform moku_private.notify_member(v_user,p_actor,'session','table-round:'||v_round,'/library?table='||t.id);
      end loop;
    when 'invite' then
      if t.owner_id<>p_actor then raise insufficient_privilege; end if;
      select id into v_user from public.profiles where username=p_args->>'username';
      if not found or not moku_private.connected(p_actor,v_user) or moku_private.quiet_for(v_user,p_actor) then
        raise insufficient_privilege;
      end if;
      if exists(select from public.study_table_invites where table_id=t.id and user_id=v_user and status='declined') then
        return '{"code":"INVITATION_DECLINED"}';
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
    'recent',coalesce((select jsonb_agg(jsonb_build_object('id',r.id,'date',r.focus_ist_date,'topic',r.topic,'seconds',r.seconds,'subjectId',r.subject_id,'taskId',r.task_id,'tableId',r.table_id,'reflection',r.reflection) order by r.focus_completed_at desc)
      from (select * from completed order by focus_completed_at desc,id desc limit 20) r),'[]'),
    'lifetimeSessions',(select count(*) from public.study_sessions where user_id=p_actor and focus_completed_at is not null),
    'completedTasks',(select count(*) from public.study_tasks where user_id=p_actor and completed_at is not null),
    'focusing',coalesce((select jsonb_agg(moku_private.profile_json(p)) from public.follows f join public.profiles p on p.id=f.followed_id
      join public.study_sessions s on s.user_id=p.id and s.status='running' and s.phase='focus' and s.deadline_at>now()
      where f.follower_id=p_actor and p.directory_visible and not moku_private.quiet_for(p_actor,p.id)
        and (moku_private.presence_json(p,p_actor)->>'status')='focusing'),'[]')
  );
$$;

create function moku_private.notify_scheduled_tables() returns void
language plpgsql set search_path='' as $$
declare invitation record;
begin
  for invitation in
    select t.id,m.user_id from public.study_tables t join public.study_table_members m on m.table_id=t.id
    where t.closed_at is null and t.round_id is null and m.left_at is null
      and t.scheduled_at>now() and t.scheduled_at<=now()+interval '15 minutes'
      and not exists(select from public.notifications n where n.user_id=m.user_id and n.event_key='table-reminder:'||t.id)
    order by t.scheduled_at,t.id,m.user_id limit 500
  loop
    perform moku_private.notify_member(invitation.user_id,null,'session','table-reminder:'||invitation.id,'/library?table='||invitation.id);
  end loop;
end;
$$;
revoke all on function moku_private.notify_scheduled_tables() from public,anon,authenticated;
grant execute on function moku_private.notify_scheduled_tables() to service_role;
select cron.schedule('moku-study-table-reminders','*/5 * * * *','select moku_private.notify_scheduled_tables()');

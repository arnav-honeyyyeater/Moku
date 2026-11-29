alter table public.study_tables add column presence_key uuid not null default gen_random_uuid();
create unique index study_table_presence_idx on public.study_tables(presence_key);

create or replace function moku_private.table_json(t public.study_tables,actor uuid) returns jsonb
language sql stable set search_path='' as $$
  select jsonb_build_object('id',t.id,'title',t.title,'subject',t.subject,'objective',t.objective,
    'visibility',t.visibility,'scheduledAt',t.scheduled_at,'capacity',t.capacity,'host',moku_private.profile_json(host),
    'isHost',t.owner_id=actor,'joined',mine.joined,
    'presenceKey',case when mine.joined then (select presence_key from public.study_tables where id=t.id) end,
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

create or replace function public.moku_can_track_table(topic text) returns boolean
language sql stable security definer set search_path='' as $$
  select (select auth.uid()) is not null
    and coalesce((select auth.jwt())->>'is_anonymous','false')='false'
    and exists(select from public.study_table_members m join public.study_tables t on t.id=m.table_id
      where m.user_id=(select auth.uid()) and m.left_at is null and t.closed_at is null and t.expires_at>now()
        and topic='moku:table:'||t.presence_key::text
        and not exists(select from public.study_table_members other
          where other.table_id=t.id and other.left_at is null and moku_private.is_blocked(m.user_id,other.user_id)));
$$;

create function moku_private.rotate_table_presence() returns trigger
language plpgsql set search_path='' as $$
begin
  update public.study_tables set presence_key=gen_random_uuid()
    where id=case when tg_op='DELETE' then old.table_id else new.table_id end and closed_at is null;
  return null;
end;
$$;
create trigger rotate_table_presence after insert or delete or update of left_at on public.study_table_members
  for each row execute function moku_private.rotate_table_presence();

create function moku_private.rotate_blocked_table_presence() returns trigger
language plpgsql set search_path='' as $$
declare
  a uuid := case when tg_op='DELETE' then old.user_id else new.user_id end;
  b uuid := case when tg_op='DELETE' then old.target_id else new.target_id end;
  room uuid;
begin
  if (case when tg_op='DELETE' then old.kind else new.kind end) <> 'block' then return null; end if;
  for room in
    update public.study_tables t set presence_key=gen_random_uuid()
    where t.closed_at is null and t.expires_at>now()
      and exists(select from public.study_table_members m where m.table_id=t.id and m.user_id=a and m.left_at is null)
      and exists(select from public.study_table_members m where m.table_id=t.id and m.user_id=b and m.left_at is null)
    returning id
  loop perform moku_private.table_changed(room,a); end loop;
  return null;
end;
$$;
create trigger rotate_blocked_table_presence after insert or delete on public.member_safety
  for each row execute function moku_private.rotate_blocked_table_presence();

revoke all on function moku_private.rotate_table_presence(),moku_private.rotate_blocked_table_presence() from public,anon,authenticated;
grant execute on function moku_private.rotate_table_presence(),moku_private.rotate_blocked_table_presence() to service_role;

create function public.moku_friend_focus(p_actor uuid)
returns jsonb language sql stable set search_path = '' as $$
  with friends as (
    select p.*, moku_private.presence_json(p, p_actor) as activity
    from public.follows outgoing
    join public.follows incoming on incoming.follower_id = outgoing.followed_id and incoming.followed_id = p_actor
    join public.profiles p on p.id = outgoing.followed_id
    where outgoing.follower_id = p_actor and not moku_private.quiet_for(p_actor, p.id)
  )
  select jsonb_build_object(
    'connections', (select count(*) from friends),
    'studying', coalesce((
      select jsonb_agg(jsonb_build_object('profile', moku_private.profile_json(p), 'activity', friends.activity)
        order by (friends.activity->>'status' = 'break'), lower(p.display_name), p.id)
      from friends join public.profiles p using (id)
      where friends.activity->>'status' in ('focusing', 'break', 'subject')
    ), '[]'::jsonb)
  );
$$;

create function moku_private.broadcast_friend_focus(p_actor uuid)
returns void language plpgsql set search_path = '' as $$
declare friend_id uuid;
begin
  for friend_id in
    select outgoing.followed_id
    from public.follows outgoing
    join public.follows incoming on incoming.follower_id = outgoing.followed_id and incoming.followed_id = p_actor
    where outgoing.follower_id = p_actor and not moku_private.quiet_for(outgoing.followed_id, p_actor)
  loop
    begin
      perform realtime.send('{}'::jsonb, 'friend-focus:changed', 'moku:user:' || friend_id::text, true);
    exception when others then raise warning 'Could not publish a friend focus update: %', sqlstate;
    end;
  end loop;
end;
$$;

create function moku_private.friend_focus_preference_changed()
returns trigger language plpgsql set search_path = '' as $$
begin
  perform moku_private.broadcast_friend_focus(new.id);
  if old.presence_audience = 'campus' or new.presence_audience = 'campus' then
    begin
      perform realtime.send('{}'::jsonb, 'study:changed', 'moku:discover', true);
    exception when others then raise warning 'Could not publish a campus focus update: %', sqlstate;
    end;
  end if;
  return new;
end;
$$;

create trigger friend_focus_preference_changed
after update of presence_audience, share_study_subject, share_study_timer, status_kind, status_subject, status_until
on public.profiles for each row
when (old.presence_audience is distinct from new.presence_audience
  or old.share_study_subject is distinct from new.share_study_subject
  or old.share_study_timer is distinct from new.share_study_timer
  or old.status_kind is distinct from new.status_kind
  or old.status_subject is distinct from new.status_subject
  or old.status_until is distinct from new.status_until)
execute function moku_private.friend_focus_preference_changed();

create or replace function moku_private.study_changed()
returns trigger language plpgsql set search_path = '' as $$
declare audience text;
begin
  begin
    perform realtime.send('{}'::jsonb, 'study:changed', 'moku:user:' || new.user_id::text, true);
    select presence_audience into audience from public.profiles where id = new.user_id;
    if audience in ('connections', 'campus') then
      perform moku_private.broadcast_friend_focus(new.user_id);
    end if;
    if audience = 'campus' and exists(select 1 from public.profiles where id = new.user_id and directory_visible) then
      perform realtime.send('{}'::jsonb, 'study:changed', 'moku:discover', true);
    end if;
  exception when others then raise warning 'Could not publish study transition: %', sqlstate;
  end;
  return new;
end;
$$;

revoke all on function public.moku_friend_focus(uuid) from public, anon, authenticated;
grant execute on function public.moku_friend_focus(uuid) to service_role;
revoke all on function moku_private.broadcast_friend_focus(uuid), moku_private.friend_focus_preference_changed() from public, anon, authenticated;
grant execute on function moku_private.broadcast_friend_focus(uuid), moku_private.friend_focus_preference_changed() to service_role;

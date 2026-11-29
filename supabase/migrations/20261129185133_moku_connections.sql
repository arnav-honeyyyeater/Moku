alter table public.profiles
  add column banner_path text,
  add column university text not null default '' check (char_length(university) <= 80),
  add column interests text[] not null default '{}' check (cardinality(interests) <= 8),
  add column directory_visible boolean not null default true,
  add column notify_social boolean not null default true,
  add column quiet_focus boolean not null default true;

create table public.follows (
  follower_id uuid references public.profiles(id) on delete cascade,
  followed_id uuid references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (follower_id, followed_id), check (follower_id <> followed_id)
);
create index follows_followed_idx on public.follows(followed_id, follower_id);

create table public.member_safety (
  user_id uuid references public.profiles(id) on delete cascade,
  target_id uuid references public.profiles(id) on delete cascade,
  kind text check (kind in ('block', 'mute')),
  primary key (user_id, target_id, kind), check (user_id <> target_id)
);
create index member_safety_target_idx on public.member_safety(target_id, user_id) where kind = 'block';

create table public.content_reports (
  id uuid primary key default gen_random_uuid(),
  reporter_id uuid not null references public.profiles(id) on delete cascade,
  profile_id uuid references public.profiles(id) on delete cascade,
  post_id uuid references public.posts(id) on delete cascade,
  reason text not null check (char_length(btrim(reason)) between 1 and 500),
  created_at timestamptz not null default now(),
  reviewed_at timestamptz,
  check (num_nonnulls(profile_id, post_id) = 1),
  unique (reporter_id, profile_id), unique (reporter_id, post_id)
);
create index content_reports_review_idx on public.content_reports(created_at) where reviewed_at is null;

alter table public.posts
  add column post_type text not null default 'general' check (post_type in ('general','question','resource','study_update','poll','invitation')),
  add column subject_tags text[] not null default '{}' check (cardinality(subject_tags) <= 5),
  add column resource_url text check (resource_url is null or (char_length(resource_url) <= 2048 and resource_url ~ '^https?://')),
  add column resource_path text unique,
  add column resource_name text check (char_length(resource_name) <= 140),
  add column poll_options text[] not null default '{}' check (cardinality(poll_options) <= 5),
  add column event_at timestamptz,
  add column accepted_answer_id uuid references public.post_comments(id) on delete set null,
  add constraint posts_format_details check (
    (post_type <> 'poll' or cardinality(poll_options) between 2 and 5)
    and (post_type <> 'resource' or resource_url is not null or resource_path is not null)
    and (post_type <> 'invitation' or event_at is not null)
  );
create index posts_format_page_idx on public.posts(post_type, created_at desc, id desc);
create index posts_subject_tags_idx on public.posts using gin(subject_tags);
alter table public.post_comments add column parent_id uuid references public.post_comments(id) on delete set null;
create index comment_parent_idx on public.post_comments(parent_id) where parent_id is not null;

create table public.post_bookmarks (
  user_id uuid references public.profiles(id) on delete cascade,
  post_id uuid references public.posts(id) on delete cascade,
  saved_at timestamptz not null default now(),
  primary key (user_id, post_id)
);
create index post_bookmarks_post_idx on public.post_bookmarks(post_id);

create table public.poll_votes (
  post_id uuid references public.posts(id) on delete cascade,
  user_id uuid references public.profiles(id) on delete cascade,
  choice smallint not null check (choice between 1 and 5),
  primary key (post_id, user_id)
);
create index poll_votes_user_idx on public.poll_votes(user_id);

create table public.notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  actor_id uuid references public.profiles(id) on delete cascade,
  kind text not null check (kind in ('follow', 'reply', 'accepted', 'reaction', 'message', 'request', 'invitation', 'deadline', 'session')),
  event_key text not null,
  destination text not null check (destination ~ '^/[A-Za-z0-9_-]'),
  created_at timestamptz not null default now(),
  read_at timestamptz,
  unique (user_id, event_key)
);
create index notifications_page_idx on public.notifications(user_id, created_at desc, id desc);
create index notifications_unread_idx on public.notifications(user_id) where read_at is null;
create index notifications_actor_idx on public.notifications(actor_id);

do $$
declare name text;
begin
  foreach name in array array['follows','member_safety','content_reports','post_bookmarks','poll_votes','notifications'] loop
    execute format('alter table public.%I enable row level security', name);
    execute format('revoke all on public.%I from public, anon, authenticated', name);
    execute format('grant select, insert, update, delete on public.%I to service_role', name);
  end loop;
end $$;

insert into storage.buckets(id, name, public, file_size_limit, allowed_mime_types)
values ('moku-documents', 'moku-documents', false, 3000000, array['application/pdf']);

create function moku_private.is_blocked(a uuid, b uuid) returns boolean
language sql stable set search_path = '' as $$
  select exists(select from public.member_safety s where s.kind = 'block' and (
    (s.user_id = a and s.target_id = b) or (s.user_id = b and s.target_id = a)
  ));
$$;

create function moku_private.quiet_for(a uuid, b uuid) returns boolean
language sql stable set search_path = '' as $$
  select moku_private.is_blocked(a,b) or exists(select from public.member_safety where user_id=a and target_id=b and kind='mute');
$$;

create function moku_private.lock_pair(a uuid, b uuid) returns void
language sql set search_path = '' as $$
  select pg_advisory_xact_lock(hashtextextended(least(a,b)::text || ':' || greatest(a,b)::text, 374512));
$$;

create or replace function moku_private.profile_json(p public.profiles)
returns jsonb language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'id',p.id,'username',p.username,'displayName',p.display_name,'bio',p.bio,
    'studyTags',p.study_tags,'interests',p.interests,'university',p.university,
    'avatarUrl',case when p.avatar_path is not null then '/api/profile/avatar/'||p.id||'?v='||p.avatar_path end,
    'bannerUrl',case when p.banner_path is not null then '/api/profile/banner/'||p.id||'?v='||p.banner_path end
  );
$$;

create function public.moku_profile_relationship(p_actor uuid, p_target uuid) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'followers',(select count(*) from public.follows where followed_id=p_target),
    'followingCount',(select count(*) from public.follows where follower_id=p_target),
    'following',exists(select from public.follows where follower_id=p_actor and followed_id=p_target),
    'followsYou',exists(select from public.follows where follower_id=p_target and followed_id=p_actor),
    'muted',exists(select from public.member_safety where user_id=p_actor and target_id=p_target and kind='mute'),
    'blocked',exists(select from public.member_safety where user_id=p_actor and target_id=p_target and kind='block'),
    'unavailable',moku_private.is_blocked(p_actor,p_target)
  );
$$;

create function public.moku_hidden_members(p_actor uuid) returns uuid[]
language sql stable set search_path = '' as $$
  select coalesce(array_agg(distinct case when user_id=p_actor then target_id else user_id end), '{}')
  from public.member_safety where user_id=p_actor or (target_id=p_actor and kind='block');
$$;

create function public.moku_set_relationship(p_actor uuid, p_target uuid, p_action text, p_value boolean, p_reason text default null) returns jsonb
language plpgsql set search_path = '' as $$
begin
  if p_actor = p_target then raise invalid_parameter_value; end if;
  if not exists(select from public.profiles where id=p_target) then raise no_data_found; end if;
  perform moku_private.lock_pair(p_actor,p_target);
  if p_action='follow' then
    if p_value then
      if moku_private.is_blocked(p_actor,p_target) then raise insufficient_privilege; end if;
      insert into public.follows values(p_actor,p_target) on conflict do nothing;
    else
      delete from public.follows where follower_id=p_actor and followed_id=p_target;
    end if;
  elsif p_action in ('block','mute') then
    if p_value then
      insert into public.member_safety values(p_actor,p_target,p_action) on conflict do nothing;
      if p_action='block' then
        delete from public.follows where (follower_id=p_actor and followed_id=p_target) or (follower_id=p_target and followed_id=p_actor);
      end if;
    else
      delete from public.member_safety where user_id=p_actor and target_id=p_target and kind=p_action;
    end if;
  elsif p_action='report' then
    insert into public.content_reports(reporter_id,profile_id,reason) values(p_actor,p_target,p_reason)
      on conflict (reporter_id,profile_id) do nothing;
  else raise invalid_parameter_value;
  end if;
  return public.moku_profile_relationship(p_actor,p_target);
end $$;

create function moku_private.notify_member(recipient uuid, actor uuid, notification_kind text, event text, href text)
returns void language plpgsql set search_path = '' as $$
declare delivered uuid;
begin
  if recipient is null or recipient=actor or moku_private.quiet_for(recipient,actor) then return; end if;
  if notification_kind in ('follow','reply','reaction') and not exists(select from public.profiles where id=recipient and notify_social) then return; end if;
  insert into public.notifications(user_id,actor_id,kind,event_key,destination)
    values(recipient,actor,notification_kind,event,href) on conflict(user_id,event_key) do nothing returning id into delivered;
  if delivered is not null then
    perform realtime.send('{}'::jsonb,'notification:changed','moku:user:'||recipient::text,true);
  end if;
end $$;

create function moku_private.news_trigger() returns trigger language plpgsql set search_path = '' as $$
declare recipient uuid;
begin
  if tg_table_name='follows' then
    perform moku_private.notify_member(new.followed_id,new.follower_id,'follow','follow:'||new.follower_id,'/u/'||(select username from public.profiles where id=new.follower_id));
  elsif tg_table_name='post_comments' then
    select author_id into recipient from public.posts where id=new.post_id;
    perform moku_private.notify_member(recipient,new.author_id,'reply','comment:'||new.id,'/posts/'||new.post_id||'#comment-'||new.id);
    select author_id into recipient from public.post_comments where id=new.parent_id;
    perform moku_private.notify_member(recipient,new.author_id,'reply','comment:'||new.id,'/posts/'||new.post_id||'#comment-'||new.id);
  elsif tg_table_name='post_hearts' then
    select author_id into recipient from public.posts where id=new.post_id;
    perform moku_private.notify_member(recipient,new.user_id,'reaction','heart:'||new.post_id||':'||new.user_id,'/posts/'||new.post_id);
  elsif tg_table_name='posts' then
    perform realtime.send(jsonb_build_object('authorId',new.author_id),'feed:changed','moku:discover',true);
  end if;
  return new;
end $$;
create trigger notify_follow after insert on public.follows for each row execute function moku_private.news_trigger();
create trigger notify_reply after insert on public.post_comments for each row execute function moku_private.news_trigger();
create trigger notify_reaction after insert on public.post_hearts for each row execute function moku_private.news_trigger();
create trigger notify_feed after insert on public.posts for each row execute function moku_private.news_trigger();

create function public.moku_notifications(p_actor uuid, p_limit integer, p_before timestamptz default null, p_before_id uuid default null)
returns jsonb language sql stable set search_path = '' as $$
  select jsonb_build_object('unread',(select count(*) from public.notifications n where user_id=p_actor and read_at is null and not moku_private.quiet_for(p_actor,n.actor_id)),
    'items',coalesce((select jsonb_agg(jsonb_build_object('id',r.id,'kind',r.kind,'path',r.destination,'createdAt',r.created_at,'readAt',r.read_at,'actor',moku_private.profile_json(p)) order by r.created_at desc,r.id desc)
      from (select n.* from public.notifications n where user_id=p_actor and not moku_private.quiet_for(p_actor,n.actor_id)
        and (p_before is null or (n.created_at,n.id)<(p_before,p_before_id)) order by n.created_at desc,n.id desc limit least(greatest(p_limit,1),51)) r
      left join public.profiles p on p.id=r.actor_id), '[]'::jsonb));
$$;

create function public.moku_read_notifications(p_actor uuid, p_id uuid default null) returns void
language sql set search_path = '' as $$
  update public.notifications set read_at=now() where user_id=p_actor and read_at is null and (p_id is null or id=p_id);
$$;

create or replace function moku_private.post_json(p public.posts, p_actor uuid)
returns jsonb language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'id', p.id, 'kind', p.kind, 'author', moku_private.profile_json(author), 'text', p.body,
    'imageUrl', case when p.image_path is not null then '/api/feed/' || p.id || '/image' end,
    'createdAt', p.created_at, 'istDate', p.ist_date, 'studySeconds', p.study_seconds,
    'studySessionCount', p.study_session_count, 'studyLabel', p.study_label,
    'heartCount', (select count(*) from public.post_hearts h where h.post_id=p.id),
    'commentCount', (select count(*) from public.post_comments c where c.post_id=p.id and not moku_private.is_blocked(p_actor,c.author_id)),
    'hearted', exists(select from public.post_hearts where post_id=p.id and user_id=p_actor),
    'bookmarked', exists(select from public.post_bookmarks where post_id=p.id and user_id=p_actor),
    'postType', case when p.kind='study_card' then 'achievement' else p.post_type end,
    'tags', p.subject_tags, 'eventAt', p.event_at, 'acceptedAnswerId', p.accepted_answer_id,
    'resourceUrl', p.resource_url, 'resourceName', p.resource_name,
    'documentUrl', case when p.resource_path is not null then '/api/feed/' || p.id || '/document' end,
    'poll', case when p.post_type='poll' then jsonb_build_object(
      'options', (select jsonb_agg(jsonb_build_object('label',item.label,'choice',item.ordinal,'votes',(select count(*) from public.poll_votes where post_id=p.id and choice=item.ordinal)) order by item.ordinal) from unnest(p.poll_options) with ordinality item(label,ordinal)),
      'choice',(select choice from public.poll_votes where post_id=p.id and user_id=p_actor)
    ) end
  ) from public.profiles author where author.id = p.author_id;
$$;

create or replace function public.moku_post(p_actor uuid,p_id uuid) returns jsonb
language sql stable set search_path = '' as $$
  select moku_private.post_json(p,p_actor) from public.posts p where p.id=p_id and not moku_private.is_blocked(p_actor,p.author_id);
$$;

create function public.moku_feed_filtered(p_actor uuid,p_limit integer,p_filter text default 'all',p_tag text default null,p_author uuid default null,p_before timestamptz default null,p_before_id uuid default null)
returns jsonb language sql stable set search_path = '' as $$
  select coalesce(jsonb_agg(moku_private.post_json(p,p_actor) order by p.created_at desc,p.id desc),'[]'::jsonb)
  from (select item.* from public.posts item
    where (p_before is null or (item.created_at,item.id)<(p_before,p_before_id))
      and not moku_private.quiet_for(p_actor,item.author_id)
      and (p_author is null or item.author_id=p_author)
      and (p_tag is null or item.subject_tags @> array[p_tag])
      and (p_filter='all' or (p_filter='following' and exists(select from public.follows where follower_id=p_actor and followed_id=item.author_id))
        or (p_filter='questions' and item.post_type='question') or (p_filter='resources' and item.post_type='resource')
        or (p_filter='saved' and exists(select from public.post_bookmarks where user_id=p_actor and post_id=item.id)))
    order by item.created_at desc,item.id desc limit least(greatest(p_limit,1),51)) p;
$$;

create or replace function public.moku_heart(p_actor uuid,p_post uuid,p_hearted boolean) returns jsonb
language plpgsql set search_path = '' as $$
begin
  perform 1 from public.posts where id=p_post and not moku_private.is_blocked(p_actor,author_id) for key share;
  if not found then raise no_data_found; end if;
  if p_hearted then insert into public.post_hearts(post_id,user_id) values(p_post,p_actor) on conflict do nothing;
  else delete from public.post_hearts where post_id=p_post and user_id=p_actor; end if;
  return jsonb_build_object('hearted',p_hearted,'heartCount',(select count(*) from public.post_hearts where post_id=p_post));
end $$;

create function public.moku_post_action(p_actor uuid,p_post uuid,p_action text,p_value boolean default true,p_choice integer default null,p_comment uuid default null,p_reason text default null)
returns jsonb language plpgsql set search_path = '' as $$
declare p public.posts%rowtype; answer_author uuid;
begin
  select * into p from public.posts where id=p_post and not moku_private.is_blocked(p_actor,author_id) for update;
  if not found then raise no_data_found; end if;
  if p_action='bookmark' then
    if p_value then insert into public.post_bookmarks(user_id,post_id) values(p_actor,p_post) on conflict do nothing;
    else delete from public.post_bookmarks where user_id=p_actor and post_id=p_post; end if;
  elsif p_action='vote' then
    if p.post_type<>'poll' or p_choice is null or not (p_choice between 1 and cardinality(p.poll_options)) then raise invalid_parameter_value; end if;
    insert into public.poll_votes(post_id,user_id,choice) values(p_post,p_actor,p_choice)
      on conflict(post_id,user_id) do update set choice=excluded.choice;
  elsif p_action='accept' then
    if p.author_id<>p_actor or p.post_type<>'question' then raise insufficient_privilege; end if;
    if p_comment is not null then
      select author_id into answer_author from public.post_comments where id=p_comment and post_id=p_post and parent_id is null and not moku_private.is_blocked(p_actor,author_id);
      if not found then raise no_data_found; end if;
    end if;
    update public.posts set accepted_answer_id=p_comment where id=p_post returning * into p;
    perform moku_private.notify_member(answer_author,p_actor,'accepted','accepted:'||p_comment,'/posts/'||p_post||'#comment-'||p_comment);
  elsif p_action='report' then
    if p.author_id=p_actor then raise invalid_parameter_value; end if;
    insert into public.content_reports(reporter_id,post_id,reason) values(p_actor,p_post,p_reason) on conflict(reporter_id,post_id) do nothing;
  else raise invalid_parameter_value;
  end if;
  return moku_private.post_json(p,p_actor);
end $$;

create or replace function moku_private.comment_json(c public.post_comments) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object('id',c.id,'author',moku_private.profile_json(author),'text',c.body,'createdAt',c.created_at,'parentId',c.parent_id)
  from public.profiles author where author.id=c.author_id;
$$;

create function public.moku_thread_comments(p_actor uuid,p_post uuid,p_limit integer,p_before timestamptz default null,p_before_id uuid default null)
returns jsonb language plpgsql stable set search_path = '' as $$
begin
  if not exists(select from public.posts where id=p_post and not moku_private.is_blocked(p_actor,author_id)) then raise no_data_found; end if;
  return (select coalesce(jsonb_agg(moku_private.comment_json(c) order by c.created_at desc,c.id desc),'[]'::jsonb)
    from (select * from public.post_comments where post_id=p_post and not moku_private.is_blocked(p_actor,author_id)
      and (p_before is null or (created_at,id)<(p_before,p_before_id))
      order by created_at desc,id desc limit least(greatest(p_limit,1),51)) c);
end $$;

create function public.moku_add_reply(p_actor uuid,p_post uuid,p_body text,p_parent uuid default null) returns jsonb
language plpgsql set search_path = '' as $$
declare c public.post_comments%rowtype;
begin
  perform 1 from public.posts where id=p_post and not moku_private.is_blocked(p_actor,author_id) for key share;
  if not found then raise no_data_found; end if;
  if p_parent is not null then
    perform 1 from public.post_comments where id=p_parent and post_id=p_post and parent_id is null and not moku_private.is_blocked(p_actor,author_id) for key share;
    if not found then raise no_data_found; end if;
  end if;
  insert into public.post_comments(post_id,author_id,body,parent_id) values(p_post,p_actor,p_body,p_parent) returning * into c;
  return moku_private.comment_json(c);
end $$;

create function public.moku_directory(p_actor uuid,p_query text default '') returns jsonb
language sql stable set search_path = '' as $$
  select coalesce(jsonb_agg(r.item order by r.is_idle,r.last_session desc nulls last,r.sort_name,r.id),'[]'::jsonb)
  from (select jsonb_build_object('profile',moku_private.profile_json(p),
      'live',case when live.id is not null then jsonb_build_object('topic',live.topic,'deadlineAt',live.deadline_at,'mode',live.mode) end) as item,
      live.id is null as is_idle,recent.last_session,lower(p.display_name) as sort_name,p.id
    from public.profiles p
    left join public.study_sessions live on live.user_id=p.id and live.phase='focus' and live.status='running' and live.deadline_at>now()
    left join lateral(select focus_completed_at as last_session from public.study_sessions where user_id=p.id and focus_completed_at is not null order by focus_completed_at desc limit 1) recent on true
    where (p.directory_visible or p.id=p_actor) and not moku_private.is_blocked(p_actor,p.id)
      and (p_query='' or strpos(p.username,lower(p_query))>0 or strpos(lower(p.display_name),lower(p_query))>0
        or exists(select from unnest(p.study_tags || p.interests) tag where strpos(lower(tag),lower(p_query))>0))
    order by is_idle,recent.last_session desc nulls last,sort_name,p.id limit 48) r;
$$;

revoke all on all functions in schema moku_private from public, anon, authenticated;
grant execute on all functions in schema moku_private to service_role;
do $$
declare f regprocedure;
begin
  for f in select p.oid::regprocedure from pg_proc p where p.pronamespace='public'::regnamespace
    and p.proname = any(array['moku_profile_relationship','moku_hidden_members','moku_set_relationship','moku_notifications','moku_read_notifications','moku_feed_filtered','moku_post_action','moku_thread_comments','moku_add_reply','moku_directory'])
  loop
    execute format('revoke all on function %s from public, anon, authenticated',f);
    execute format('grant execute on function %s to service_role',f);
  end loop;
end $$;

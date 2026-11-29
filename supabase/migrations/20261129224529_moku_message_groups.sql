create table public.dm_groups (
  id uuid primary key default gen_random_uuid(),
  creator_id uuid references public.profiles(id) on delete set null,
  creation_id uuid not null,
  owner_id uuid not null references public.profiles(id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 64),
  revision integer not null default 1 check (revision > 0),
  next_seq bigint not null default 0 check (next_seq >= 0),
  created_at timestamptz not null default now(),
  last_message_at timestamptz,
  closed_at timestamptz,
  unique (creator_id, creation_id)
);
create index dm_groups_owner_idx on public.dm_groups(owner_id);
create table public.dm_group_members (
  group_id uuid not null references public.dm_groups(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  state text not null check (state in ('invited','active','declined','removed')),
  joined_at timestamptz,
  read_seq bigint not null default 0 check (read_seq >= 0),
  primary key (group_id,user_id)
);
create index dm_group_members_user_idx on public.dm_group_members(user_id,group_id);
create table public.dm_group_messages (
  group_id uuid not null references public.dm_groups(id) on delete cascade,
  seq bigint not null check (seq > 0),
  client_id uuid not null,
  sender_id uuid not null references public.profiles(id) on delete cascade,
  digest text not null check (digest ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default now(),
  primary key (group_id,seq),
  unique (group_id,client_id)
);
create index dm_group_messages_sender_idx on public.dm_group_messages(sender_id);
create table public.dm_group_copies (
  group_id uuid not null,
  seq bigint not null,
  recipient_id uuid not null references public.profiles(id) on delete cascade,
  sender_key_id uuid not null,
  recipient_key_id uuid not null,
  iv text not null check (iv ~ '^[A-Za-z0-9_-]{16}$'),
  ciphertext text not null check (char_length(ciphertext) between 23 and 10688 and ciphertext ~ '^[A-Za-z0-9_-]+$'),
  primary key (group_id,seq,recipient_id),
  foreign key (group_id,seq) references public.dm_group_messages(group_id,seq) on delete cascade
);
create index dm_group_copies_recipient_idx on public.dm_group_copies(recipient_id,group_id,seq);

alter table public.dm_groups enable row level security;
alter table public.dm_group_members enable row level security;
alter table public.dm_group_messages enable row level security;
alter table public.dm_group_copies enable row level security;
revoke all on public.dm_groups,public.dm_group_members,public.dm_group_messages,public.dm_group_copies from public,anon,authenticated;
grant select, insert, update, delete on public.dm_groups,public.dm_group_members,public.dm_group_messages,public.dm_group_copies to service_role;

create function moku_private.dm_group_person(p public.profiles,i public.dm_identities)
returns jsonb language sql stable set search_path = '' as $$
  select jsonb_build_object('id',p.id,'displayName',p.display_name,'username',p.username,
    'avatarUrl',moku_private.profile_json(p)->'avatarUrl',
    'identity',case when i.user_id is not null then jsonb_build_object('userId',i.user_id,'keyId',i.key_id,'publicKey',i.public_key) end);
$$;

create function moku_private.dm_group_invitations_allowed(a uuid,b uuid)
returns boolean language sql stable set search_path = '' as $$
  select not moku_private.is_blocked(a,b)
    and exists (select 1 from public.dm_identities where user_id=b)
    and (moku_private.connected(a,b) or exists (
      select 1 from public.dm_threads where user_a=least(a,b) and user_b=greatest(a,b) and request_status='accepted'
    ));
$$;

create function moku_private.dm_group_refresh(p_group uuid,p_also uuid default null)
returns void language plpgsql set search_path = '' as $$
declare recipient uuid;
begin
  for recipient in select user_id from public.dm_group_members where group_id=p_group and state in ('active','invited')
    union select p_also where p_also is not null
  loop
    begin
      perform realtime.send(jsonb_build_object('groupId',p_group), 'dm:changed', 'moku:user:' || recipient::text, true);
    exception when others then raise warning 'Could not publish a group update: %', sqlstate;
    end;
  end loop;
end;
$$;

create function public.moku_dm_group_list(p_actor uuid,p_group uuid default null)
returns jsonb language sql stable set search_path = '' as $$
  select coalesce(jsonb_agg(result.item order by result.updated_at desc,result.id),'[]'::jsonb)
  from (
    select g.id, coalesce(g.last_message_at,g.created_at) as updated_at,
      jsonb_build_object('id',g.id,'name',g.name,'ownerId',g.owner_id,'revision',g.revision,
        'state',own.state,'lastMessageAt',g.last_message_at,'unread',greatest(g.next_seq-own.read_seq,0),
        'members',case when own.state='active' then coalesce((
          select jsonb_agg(moku_private.dm_group_person(p,i) || jsonb_build_object('state',m.state)
            order by (m.user_id=g.owner_id) desc, lower(p.display_name), m.user_id)
          from public.dm_group_members m join public.profiles p on p.id=m.user_id
          left join public.dm_identities i on i.user_id=m.user_id
          where m.group_id=g.id and m.state in ('active','invited')
            and (not moku_private.is_blocked(p_actor,m.user_id) or p_actor=g.owner_id)
        ),'[]'::jsonb) else '[]'::jsonb end) as item
    from public.dm_group_members own join public.dm_groups g on g.id=own.group_id
    where own.user_id=p_actor and own.state in ('active','invited') and g.closed_at is null
      and (p_group is null or g.id=p_group)
    order by coalesce(g.last_message_at,g.created_at) desc,g.id limit 50
  ) result;
$$;

create function public.moku_dm_group_create(p_actor uuid,p_request uuid,p_name text,p_people uuid[])
returns uuid language plpgsql set search_path = '' as $$
declare result uuid; person uuid;
begin
  select id into result from public.dm_groups where creator_id=p_actor and creation_id=p_request;
  if found then return result; end if;
  if cardinality(p_people) not between 2 and 7 or p_actor=any(p_people)
    or (select count(distinct id) from unnest(p_people) id) <> cardinality(p_people)
    or p_request is null or char_length(btrim(p_name)) not between 1 and 64 then
    raise invalid_parameter_value;
  end if;
  if not exists(select 1 from public.dm_identities where user_id=p_actor) then raise insufficient_privilege; end if;
  foreach person in array p_people loop
    if not moku_private.dm_group_invitations_allowed(p_actor, person) then raise insufficient_privilege; end if;
  end loop;
  if exists (
    select 1 from unnest(p_people) a join unnest(p_people) b on a<b where moku_private.is_blocked(a,b)
  ) then raise insufficient_privilege; end if;
  insert into public.dm_groups(creator_id,creation_id,owner_id,name)
    values(p_actor,p_request,p_actor,btrim(p_name)) on conflict(creator_id,creation_id) do nothing returning id into result;
  if not found then
    select id into strict result from public.dm_groups where creator_id=p_actor and creation_id=p_request;
    return result;
  end if;
  insert into public.dm_group_members(group_id,user_id,state,joined_at) values(result,p_actor,'active',now());
  insert into public.dm_group_members(group_id,user_id,state) select result,id,'invited' from unnest(p_people) id;
  foreach person in array p_people loop
    perform moku_private.notify_member(person,p_actor,'request','group-invite:' || result::text,'/inbox?group=' || result::text);
  end loop;
  perform moku_private.dm_group_refresh(result);
  return result;
end;
$$;

create function public.moku_dm_group_action(p_actor uuid,p_group uuid,p_action text,p_member uuid default null,p_seq bigint default null)
returns void language plpgsql set search_path = '' as $$
declare g public.dm_groups; own text; target_state text;
begin
  select * into g from public.dm_groups where id=p_group and closed_at is null for update;
  if not found then raise no_data_found; end if;
  select state into own from public.dm_group_members where group_id=p_group and user_id=p_actor;
  if not found or own not in ('active','invited') then raise no_data_found; end if;

  if p_action='ack' and own='active' and p_seq between 1 and g.next_seq then
    update public.dm_group_members set read_seq=greatest(read_seq,p_seq) where group_id=p_group and user_id=p_actor;
    return;
  end if;

  if p_action in ('accept','decline') and own='invited' then
    if p_action='accept' and (
      not exists(select 1 from public.dm_identities where user_id=p_actor) or exists (
        select 1 from public.dm_group_members where group_id=p_group and state='active' and moku_private.is_blocked(p_actor,user_id)
      )
    ) then raise insufficient_privilege; end if;
    update public.dm_group_members set state=case when p_action='accept' then 'active' else 'declined' end,
      joined_at=case when p_action='accept' then now() end, read_seq=g.next_seq
      where group_id=p_group and user_id=p_actor;
    if p_action='accept' then update public.dm_groups set revision=revision+1 where id=p_group; end if;
  elsif p_action='leave' and own='active' then
    update public.dm_group_members set state='removed' where group_id=p_group and user_id=p_actor;
    if g.owner_id=p_actor then
      select user_id into p_member from public.dm_group_members where group_id=p_group and state='active' order by joined_at,user_id limit 1;
      if found then update public.dm_groups set owner_id=p_member where id=p_group;
      else update public.dm_groups set closed_at=now() where id=p_group;
      end if;
    end if;
    update public.dm_groups set revision=revision+1 where id=p_group;
  elsif p_action in ('invite','remove') and g.owner_id=p_actor and p_member<>p_actor then
    select state into target_state from public.dm_group_members where group_id=p_group and user_id=p_member;
    if p_action='invite' then
      if target_state in ('active','invited') then return; end if;
      if not moku_private.dm_group_invitations_allowed(p_actor,p_member)
        or (select count(*) from public.dm_group_members where group_id=p_group and state in ('active','invited')) >= 8
        or exists(select 1 from public.dm_group_members where group_id=p_group and state='active' and moku_private.is_blocked(p_member,user_id))
      then raise insufficient_privilege; end if;
      insert into public.dm_group_members(group_id,user_id,state) values(p_group,p_member,'invited')
        on conflict(group_id,user_id) do update set state='invited',joined_at=null,read_seq=0;
      perform moku_private.notify_member(p_member,p_actor,'request','group-invite:' || p_group::text || ':' || g.revision::text,'/inbox?group=' || p_group::text);
    elsif target_state in ('active','invited') then
      update public.dm_group_members set state='removed' where group_id=p_group and user_id=p_member;
      update public.dm_groups set revision=revision+1 where id=p_group;
    else return;
    end if;
  else raise insufficient_privilege;
  end if;
  perform moku_private.dm_group_refresh(p_group,p_actor);
  if p_member is not null and p_action='remove' then perform moku_private.dm_group_refresh(p_group,p_member); end if;
end;
$$;

create function public.moku_dm_group_send(p_actor uuid,p_group uuid,p_revision integer,p_client uuid,p_digest text,p_copies jsonb)
returns bigint language plpgsql set search_path = '' as $$
declare g public.dm_groups; earlier public.dm_group_messages; participant record; active integer; seq bigint; other uuid;
begin
  select * into g from public.dm_groups where id=p_group and closed_at is null for update;
  if not found or not exists(select 1 from public.dm_group_members where group_id=p_group and user_id=p_actor and state='active') then
    raise no_data_found;
  end if;
  select * into earlier from public.dm_group_messages where group_id=p_group and client_id=p_client;
  if found then
    if earlier.sender_id=p_actor and earlier.digest=p_digest then return earlier.seq; end if;
    raise unique_violation;
  end if;
  if g.revision<>p_revision then raise sqlstate 'P0001' using message='Group membership changed'; end if;
  select count(*)::integer into active from public.dm_group_members where group_id=p_group and state='active';
  if active<2 or active>8 or jsonb_array_length(p_copies)<>active then raise invalid_parameter_value; end if;
  for participant in
    select a.user_id as a,b.user_id as b from public.dm_group_members a
    join public.dm_group_members b on b.group_id=a.group_id and a.user_id<b.user_id
    where a.group_id=p_group and a.state='active' and b.state='active'
    order by a.user_id,b.user_id
  loop
    perform moku_private.lock_pair(participant.a,participant.b);
    if moku_private.is_blocked(participant.a,participant.b) then raise insufficient_privilege; end if;
  end loop;
  if (select count(distinct copy->>'recipientId') from jsonb_array_elements(p_copies) copy)<>active
    or exists (
      select 1 from jsonb_array_elements(p_copies) copy
      where not exists (
        select 1 from public.dm_group_members member join public.dm_identities recipient on recipient.user_id=member.user_id
        join public.dm_identities sender on sender.user_id=p_actor
        where member.group_id=p_group and member.state='active'
          and member.user_id=(copy->>'recipientId')::uuid and recipient.key_id=(copy->>'recipientKeyId')::uuid
          and sender.key_id=(copy->>'senderKeyId')::uuid
      )
    ) then raise sqlstate 'P0001' using message='A group identity changed'; end if;
  update public.dm_groups set next_seq=next_seq+1,last_message_at=clock_timestamp() where id=p_group returning next_seq into seq;
  insert into public.dm_group_messages(group_id,seq,client_id,sender_id,digest) values(p_group,seq,p_client,p_actor,p_digest);
  insert into public.dm_group_copies(group_id,seq,recipient_id,sender_key_id,recipient_key_id,iv,ciphertext)
    select p_group,seq,(copy->>'recipientId')::uuid,(copy->>'senderKeyId')::uuid,(copy->>'recipientKeyId')::uuid,copy->>'iv',copy->>'ciphertext'
    from jsonb_array_elements(p_copies) copy;
  update public.dm_group_members set read_seq=seq where group_id=p_group and user_id=p_actor;
  for other in select user_id from public.dm_group_members where group_id=p_group and state='active' and user_id<>p_actor
  loop perform moku_private.notify_member(other,p_actor,'message','group-message:' || p_client::text,'/inbox?group=' || p_group::text); end loop;
  perform moku_private.dm_group_refresh(p_group);
  return seq;
end;
$$;

create function public.moku_dm_group_history(p_actor uuid,p_group uuid,p_after bigint default null,p_before bigint default null)
returns jsonb language plpgsql stable set search_path = '' as $$
declare result jsonb;
begin
  if not exists (select 1 from public.dm_group_members m join public.dm_groups g on g.id=m.group_id
    where m.group_id=p_group and m.user_id=p_actor and m.state='active' and g.closed_at is null)
  then raise no_data_found; end if;
  select coalesce(jsonb_agg(item order by seq),'[]'::jsonb) into result from (
    select m.seq, jsonb_build_object('version',1,'threadId',m.group_id,'seq',m.seq,'clientId',m.client_id,
      'senderId',m.sender_id,'recipientId',c.recipient_id,'senderKeyId',c.sender_key_id,'recipientKeyId',c.recipient_key_id,
      'createdAt',m.created_at,'iv',c.iv,'ciphertext',c.ciphertext,'sender',moku_private.dm_group_person(p,i)) as item
    from public.dm_group_copies c join public.dm_group_messages m using(group_id,seq)
    join public.profiles p on p.id=m.sender_id left join public.dm_identities i on i.user_id=m.sender_id
    where c.group_id=p_group and c.recipient_id=p_actor and not moku_private.is_blocked(p_actor,m.sender_id)
      and (p_after is null or c.seq>p_after) and (p_before is null or c.seq<p_before)
    order by case when p_after is not null then c.seq end asc, c.seq desc limit 51
  ) messages;
  return result;
end;
$$;

create function public.moku_group_file_allowed(p_actor uuid,p_thread uuid,p_file uuid,p_owner uuid)
returns boolean language sql stable set search_path = '' as $$
  select exists (
    select 1 from public.dm_groups g join public.dm_group_members own on own.group_id=g.id
    where g.id=p_thread and g.closed_at is null and own.user_id=p_actor and own.state='active'
      and not moku_private.is_blocked(p_actor,p_owner)
      and ((p_file is null and p_actor=p_owner and
        exists(select 1 from public.dm_group_members where group_id=g.id and state='active' and user_id<>p_actor))
        or exists (select 1 from public.dm_group_messages m join public.dm_group_copies c using(group_id,seq)
          where m.group_id=g.id and m.client_id=p_file and m.sender_id=p_owner and c.recipient_id=p_actor))
  );
$$;

create or replace function public.moku_unlinked_dm_files(p_actor uuid)
returns table(id uuid, path text) language sql stable set search_path = '' as $$
  select f.id,f.path from public.dm_files f where f.owner_id=p_actor and f.created_at<now()-interval '7 days'
    and ((not f.is_group and not exists(select 1 from public.dm_messages m where m.thread_id=f.thread_id and m.client_id=f.id and m.sender_id=p_actor))
      or (f.is_group and not exists(select 1 from public.dm_group_messages m where m.group_id=f.thread_id and m.client_id=f.id and m.sender_id=p_actor)))
  order by f.created_at limit 8;
$$;

revoke all on function public.moku_dm_group_list(uuid,uuid),public.moku_dm_group_create(uuid,uuid,text,uuid[]),
  public.moku_dm_group_action(uuid,uuid,text,uuid,bigint),public.moku_dm_group_send(uuid,uuid,integer,uuid,text,jsonb),
  public.moku_dm_group_history(uuid,uuid,bigint,bigint),public.moku_group_file_allowed(uuid,uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function public.moku_dm_group_list(uuid,uuid),public.moku_dm_group_create(uuid,uuid,text,uuid[]),
  public.moku_dm_group_action(uuid,uuid,text,uuid,bigint),public.moku_dm_group_send(uuid,uuid,integer,uuid,text,jsonb),
  public.moku_dm_group_history(uuid,uuid,bigint,bigint),public.moku_group_file_allowed(uuid,uuid,uuid,uuid) to service_role;
revoke all on function moku_private.dm_group_person(public.profiles,public.dm_identities),
  moku_private.dm_group_invitations_allowed(uuid,uuid),moku_private.dm_group_refresh(uuid,uuid) from public,anon,authenticated;
grant execute on function moku_private.dm_group_person(public.profiles,public.dm_identities),
  moku_private.dm_group_invitations_allowed(uuid,uuid),moku_private.dm_group_refresh(uuid,uuid) to service_role;

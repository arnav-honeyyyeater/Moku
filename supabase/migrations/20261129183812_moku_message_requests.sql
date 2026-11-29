alter table public.dm_threads
  add column request_status text not null default 'accepted' check (request_status in ('pending','accepted','declined')),
  add column requested_by uuid check (requested_by is null or requested_by in (user_a,user_b));
grant update (request_status) on public.dm_threads to service_role;

create table public.dm_member_state (
  thread_id uuid references public.dm_threads(id) on delete cascade,
  user_id uuid references public.profiles(id) on delete cascade,
  delivered_seq bigint not null default 0 check (delivered_seq >= 0),
  read_seq bigint not null default 0 check (read_seq between 0 and delivered_seq),
  share_receipts boolean not null default false,
  muted boolean not null default false,
  primary key (thread_id,user_id)
);
create index dm_member_state_user_idx on public.dm_member_state(user_id);
alter table public.dm_member_state enable row level security;
revoke all on public.dm_member_state from public,anon,authenticated;
grant select,insert,update on public.dm_member_state to service_role;

create or replace function public.moku_start_dm(p_actor uuid,p_peer uuid) returns public.dm_threads
language plpgsql security invoker set search_path = '' as $$
declare r public.dm_threads;
begin
  if p_actor is null or p_peer is null or p_actor=p_peer then raise invalid_parameter_value; end if;
  if moku_private.is_blocked(p_actor,p_peer) then raise no_data_found; end if;
  if not exists(select from public.dm_identities where user_id=p_actor) or not exists(select from public.dm_identities where user_id=p_peer) then
    raise exception 'Inbox setup is required' using errcode='P0001';
  end if;
  select * into r from public.dm_threads where user_a=least(p_actor,p_peer) and user_b=greatest(p_actor,p_peer);
  if found then return r; end if;
  perform moku_private.lock_pair(p_actor,p_peer);
  if moku_private.is_blocked(p_actor,p_peer) then raise no_data_found; end if;
  insert into public.dm_threads(user_a,user_b,request_status,requested_by)
    values(least(p_actor,p_peer),greatest(p_actor,p_peer),
      case when (select count(*) from public.follows where (follower_id=p_actor and followed_id=p_peer) or (follower_id=p_peer and followed_id=p_actor))=2 then 'accepted' else 'pending' end,p_actor)
    on conflict(user_a,user_b) do nothing returning * into r;
  if not found then
    select * into strict r from public.dm_threads where user_a=least(p_actor,p_peer) and user_b=greatest(p_actor,p_peer);
  elsif r.request_status='pending' then
    perform moku_private.notify_member(p_peer,p_actor,'request','dm-request:'||r.id,'/inbox?thread='||r.id);
  end if;
  return r;
end $$;

create function moku_private.dm_before_send() returns trigger language plpgsql set search_path = '' as $$
declare t public.dm_threads;
begin
  perform moku_private.lock_pair(new.sender_id,new.recipient_id);
  if moku_private.is_blocked(new.sender_id,new.recipient_id) then raise insufficient_privilege; end if;
  select * into t from public.dm_threads where id=new.thread_id;
  if t.request_status='declined' or (t.request_status='pending' and (t.requested_by<>new.sender_id or t.next_seq>0)) then
    raise insufficient_privilege;
  end if;
  return new;
end $$;
create trigger dm_before_send before insert on public.dm_messages for each row execute function moku_private.dm_before_send();

create function moku_private.dm_notice() returns trigger language plpgsql set search_path = '' as $$
begin
  if not exists(select from public.dm_member_state where thread_id=new.thread_id and user_id=new.recipient_id and muted)
    and exists(select from public.dm_threads where id=new.thread_id and request_status='accepted') then
    perform moku_private.notify_member(new.recipient_id,new.sender_id,'message','dm-message:'||new.thread_id||':'||new.seq,'/inbox?thread='||new.thread_id);
  end if;
  return new;
end $$;
create trigger dm_notice after insert on public.dm_messages for each row execute function moku_private.dm_notice();

create function public.moku_dm_activity(p_actor uuid,p_thread uuid,p_action text,p_value boolean default true,p_seq bigint default null)
returns void language plpgsql set search_path = '' as $$
declare t public.dm_threads; peer uuid; v_max bigint;
begin
  select * into t from public.dm_threads where id=p_thread and p_actor in(user_a,user_b) for update;
  if not found then raise no_data_found; end if;
  peer := case when t.user_a=p_actor then t.user_b else t.user_a end;
  perform moku_private.lock_pair(p_actor,peer);
  if moku_private.is_blocked(p_actor,peer) then raise no_data_found; end if;
  if p_action='typing' then
    if t.request_status <> 'accepted' then return; end if;
    perform realtime.send(jsonb_build_object('threadId',p_thread,'actorId',p_actor),'dm:typing','moku:user:'||peer,true);
    return;
  elsif p_action='respond' then
    if t.request_status<>'pending' or t.requested_by=p_actor then raise insufficient_privilege; end if;
    update public.dm_threads set request_status=case when p_value then 'accepted' else 'declined' end where id=p_thread;
  elsif p_action='ack' then
    if p_seq is null then raise invalid_parameter_value; end if;
    select coalesce(max(seq),0) into v_max from public.dm_messages where thread_id=p_thread and recipient_id=p_actor and seq<=p_seq;
    insert into public.dm_member_state(thread_id,user_id,delivered_seq,read_seq) values(p_thread,p_actor,v_max,case when p_value then v_max else 0 end)
      on conflict(thread_id,user_id) do update set delivered_seq=greatest(dm_member_state.delivered_seq,excluded.delivered_seq),
      read_seq=greatest(dm_member_state.read_seq,excluded.read_seq)
      where dm_member_state.delivered_seq<excluded.delivered_seq or dm_member_state.read_seq<excluded.read_seq;
    if not found then return; end if;
  elsif p_action='mute' then
    insert into public.dm_member_state(thread_id,user_id,muted) values(p_thread,p_actor,p_value)
      on conflict(thread_id,user_id) do update set muted=excluded.muted;
  elsif p_action='receipts' then
    insert into public.dm_member_state(thread_id,user_id,share_receipts) values(p_thread,p_actor,p_value)
      on conflict(thread_id,user_id) do update set share_receipts=excluded.share_receipts;
  else raise invalid_parameter_value;
  end if;
  perform realtime.send('{}'::jsonb,'dm:changed','moku:user:'||peer,true);
end $$;

create function public.moku_dm_summaries(p_actor uuid,p_threads uuid[]) returns jsonb
language sql stable set search_path = '' as $$
  select coalesce(jsonb_object_agg(t.id,jsonb_build_object(
    'unread',(select count(*) from public.dm_messages m where m.thread_id=t.id and m.recipient_id=p_actor and m.seq>coalesce(own.read_seq,0)),
    'deliveredSeq',coalesce(other.delivered_seq,0),'readSeq',case when other.share_receipts then other.read_seq end,
    'muted',coalesce(own.muted,false),'shareReceipts',coalesce(own.share_receipts,false)
  )), '{}'::jsonb)
  from public.dm_threads t
  left join public.dm_member_state own on own.thread_id=t.id and own.user_id=p_actor
  left join public.dm_member_state other on other.thread_id=t.id and other.user_id<>p_actor
  where t.id=any(p_threads) and p_actor in(t.user_a,t.user_b) and not moku_private.is_blocked(t.user_a,t.user_b);
$$;

revoke all on all functions in schema moku_private from public,anon,authenticated;
grant execute on all functions in schema moku_private to service_role;
revoke all on function public.moku_dm_activity(uuid,uuid,text,boolean,bigint), public.moku_dm_summaries(uuid,uuid[]) from public,anon,authenticated;
grant execute on function public.moku_dm_activity(uuid,uuid,text,boolean,bigint), public.moku_dm_summaries(uuid,uuid[]) to service_role;

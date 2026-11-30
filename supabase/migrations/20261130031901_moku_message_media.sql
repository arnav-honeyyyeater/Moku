create function public.moku_dm_people(p_actor uuid, p_query text)
returns setof public.profiles language sql stable set search_path = '' as $$
  select p.* from public.profiles p
  where p.id <> p_actor and char_length(p_query) between 2 and 48
    and (p.directory_visible or p.username = lower(p_query))
    and not moku_private.is_blocked(p_actor, p.id)
    and (strpos(p.username, lower(p_query)) > 0 or strpos(lower(p.display_name), lower(p_query)) > 0)
  order by (p.username = lower(p_query)) desc, lower(p.display_name), p.id
  limit 8;
$$;

create function public.moku_dm_previews(p_actor uuid, p_threads uuid[])
returns setof public.dm_messages language sql stable set search_path = '' as $$
  select m.* from public.dm_threads t
  cross join lateral (
    select d.* from public.dm_messages d where d.thread_id = t.id order by d.seq desc limit 3
  ) m
  where cardinality(p_threads) <= 15 and t.id = any(p_threads)
    and p_actor in (t.user_a, t.user_b) and t.request_status = 'accepted'
    and not moku_private.is_blocked(t.user_a, t.user_b)
  order by m.thread_id, m.seq desc;
$$;

create table public.dm_files (
  id uuid primary key,
  owner_id uuid not null references public.profiles(id) on delete cascade,
  thread_id uuid not null,
  is_group boolean not null default false,
  bytes integer not null check (bytes between 17 and 2097168),
  digest text not null check (digest ~ '^[0-9a-f]{64}$'),
  path text not null unique,
  created_at timestamptz not null default now()
);
create index dm_files_owner_created_idx on public.dm_files(owner_id, created_at);
alter table public.dm_files enable row level security;
revoke all on public.dm_files from public, anon, authenticated;
grant select, insert, delete on public.dm_files to service_role;

insert into storage.buckets(id, name, public, file_size_limit, allowed_mime_types)
values ('moku-encrypted-files', 'moku-encrypted-files', false, 2097168, array['application/octet-stream']);

create function public.moku_dm_file_allowed(p_actor uuid, p_thread uuid, p_file uuid, p_owner uuid)
returns boolean language sql stable set search_path = '' as $$
  select exists (
    select 1 from public.dm_threads t where t.id = p_thread and p_actor in (t.user_a, t.user_b)
      and t.request_status = 'accepted' and not moku_private.is_blocked(t.user_a, t.user_b)
      and (
        (p_file is null and p_actor = p_owner) or exists (
          select 1 from public.dm_messages m where m.thread_id = t.id and m.client_id = p_file and m.sender_id = p_owner
        )
      )
  );
$$;

create function public.moku_unlinked_dm_files(p_actor uuid)
returns table(id uuid, path text) language sql stable set search_path = '' as $$
  select f.id, f.path from public.dm_files f
  where f.owner_id = p_actor and not f.is_group and f.created_at < now() - interval '7 days'
    and not exists (select 1 from public.dm_messages m where m.thread_id = f.thread_id and m.client_id = f.id and m.sender_id = p_actor)
  order by f.created_at limit 8;
$$;

revoke all on function public.moku_dm_people(uuid,text), public.moku_dm_previews(uuid,uuid[]),
  public.moku_dm_file_allowed(uuid,uuid,uuid,uuid), public.moku_unlinked_dm_files(uuid) from public, anon, authenticated;
grant execute on function public.moku_dm_people(uuid,text), public.moku_dm_previews(uuid,uuid[]),
  public.moku_dm_file_allowed(uuid,uuid,uuid,uuid), public.moku_unlinked_dm_files(uuid) to service_role;

-- Multi Chat: safe alignment with the existing conversations schema.
-- Does not drop tables or delete existing messages/conversations.
create table if not exists public.profiles (
 id uuid primary key references auth.users(id) on delete cascade,
 username text unique not null,
 display_name text not null default 'User',
 avatar_url text,
 created_at timestamptz not null default now()
);
create table if not exists public.conversations (
 id uuid primary key default gen_random_uuid(),
 kind text not null default 'direct',
 title text,
 created_by uuid not null references auth.users(id) on delete cascade,
 created_at timestamptz not null default now()
);
create table if not exists public.conversation_members (
 conversation_id uuid not null references public.conversations(id) on delete cascade,
 user_id uuid not null references auth.users(id) on delete cascade,
 role text not null default 'member',
 joined_at timestamptz not null default now(),
 primary key(conversation_id,user_id)
);
create table if not exists public.messages (
 id uuid primary key default gen_random_uuid(),
 conversation_id uuid not null references public.conversations(id) on delete cascade,
 sender_id uuid not null references auth.users(id) on delete cascade,
 body text not null check(length(body) between 1 and 4000),
 created_at timestamptz not null default now()
);
create index if not exists messages_conversation_created_idx on public.messages(conversation_id,created_at);

create or replace function public.make_username(raw text, user_id uuid)
returns text language plpgsql immutable as $$
declare candidate text;
begin
 candidate := lower(regexp_replace(coalesce(raw,''),'[^a-zA-Z0-9_一-龯ぁ-んァ-ン]','','g'));
 if length(candidate)<3 then candidate := 'user_' || replace(user_id::text,'-',''); end if;
 return candidate;
end;
$$;
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path=public as $$
declare base_name text; candidate text; suffix int:=0;
begin
 base_name := coalesce(new.raw_user_meta_data->>'display_name','User');
 candidate := public.make_username(base_name,new.id);
 while exists(select 1 from public.profiles p where p.username=candidate) loop
  suffix:=suffix+1; candidate:=public.make_username(base_name,new.id)||suffix::text;
 end loop;
 insert into public.profiles(id,username,display_name) values(new.id,candidate,base_name);
 return new;
end;
$$;
drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users for each row execute procedure public.handle_new_user();

create or replace function public.is_conversation_member(target_id uuid)
returns boolean language sql stable security definer set search_path=public
as $$ select exists(select 1 from public.conversation_members cm where cm.conversation_id=target_id and cm.user_id=auth.uid()); $$;
create or replace function public.is_conversation_creator(target_id uuid)
returns boolean language sql stable security definer set search_path=public
as $$ select exists(select 1 from public.conversations c where c.id=target_id and c.created_by=auth.uid()); $$;

alter table public.profiles enable row level security;
alter table public.conversations enable row level security;
alter table public.conversation_members enable row level security;
alter table public.messages enable row level security;

drop policy if exists "profiles readable to signed in users" on public.profiles;
create policy "profiles readable to signed in users" on public.profiles for select to authenticated using(true);
drop policy if exists "users update own profile" on public.profiles;
create policy "users update own profile" on public.profiles for update to authenticated using(id=auth.uid()) with check(id=auth.uid());

drop policy if exists "members read conversations" on public.conversations;
create policy "members read conversations" on public.conversations for select to authenticated using(public.is_conversation_member(id));
drop policy if exists "signed users create conversations" on public.conversations;
create policy "signed users create conversations" on public.conversations for insert to authenticated with check(created_by=auth.uid());

drop policy if exists "users read own conversation memberships" on public.conversation_members;
create policy "users read own conversation memberships" on public.conversation_members for select to authenticated using(user_id=auth.uid());
drop policy if exists "conversation creator adds members" on public.conversation_members;
create policy "conversation creator adds members" on public.conversation_members for insert to authenticated with check(public.is_conversation_creator(conversation_id));

drop policy if exists "members read conversation messages" on public.messages;
create policy "members read conversation messages" on public.messages for select to authenticated using(public.is_conversation_member(conversation_id));
drop policy if exists "members send conversation messages" on public.messages;
create policy "members send conversation messages" on public.messages for insert to authenticated with check(sender_id=auth.uid() and public.is_conversation_member(conversation_id));

grant usage on schema public to authenticated;
grant select,update on public.profiles to authenticated;
grant select,insert on public.conversations to authenticated;
grant select,insert on public.conversation_members to authenticated;
grant select,insert on public.messages to authenticated;


-- Per-user read position for each conversation.
create table if not exists public.conversation_reads (
 conversation_id uuid not null references public.conversations(id) on delete cascade,
 user_id uuid not null references auth.users(id) on delete cascade,
 last_read_at timestamptz not null default now(),
 primary key (conversation_id,user_id)
);
alter table public.conversation_reads enable row level security;
drop policy if exists "users read own conversation read positions" on public.conversation_reads;
create policy "users read own conversation read positions"
 on public.conversation_reads for select to authenticated using (user_id=auth.uid());
drop policy if exists "users create own conversation read positions" on public.conversation_reads;
create policy "users create own conversation read positions"
 on public.conversation_reads for insert to authenticated with check (user_id=auth.uid() and public.is_conversation_member(conversation_id));
drop policy if exists "users update own conversation read positions" on public.conversation_reads;
create policy "users update own conversation read positions"
 on public.conversation_reads for update to authenticated using (user_id=auth.uid()) with check (user_id=auth.uid() and public.is_conversation_member(conversation_id));
grant select,insert,update on public.conversation_reads to authenticated;


-- Online/offline presence. Only users who share a conversation can view each other's status.
create table if not exists public.user_presence (
 user_id uuid primary key references auth.users(id) on delete cascade,
 is_online boolean not null default false,
 last_seen_at timestamptz not null default now()
);
alter table public.user_presence enable row level security;
create or replace function public.can_view_presence(target_user_id uuid)
returns boolean language sql stable security definer set search_path=public
as $$
 select target_user_id=auth.uid() or exists(
  select 1 from public.conversation_members mine
  join public.conversation_members theirs on theirs.conversation_id=mine.conversation_id
  where mine.user_id=auth.uid() and theirs.user_id=target_user_id
 );
$$;
drop policy if exists "users read shared chat presence" on public.user_presence;
create policy "users read shared chat presence" on public.user_presence
 for select to authenticated using (public.can_view_presence(user_id));
drop policy if exists "users manage own presence" on public.user_presence;
create policy "users manage own presence" on public.user_presence
 for all to authenticated using (user_id=auth.uid()) with check (user_id=auth.uid());
grant select,insert,update on public.user_presence to authenticated;

-- Members can see the member list of conversations they belong to.
drop policy if exists "users read own conversation memberships" on public.conversation_members;
drop policy if exists "members read shared conversation memberships" on public.conversation_members;
create policy "members read shared conversation memberships" on public.conversation_members
 for select to authenticated using (public.is_conversation_member(conversation_id));


-- Allow authors to edit and delete only their own messages.
alter table public.messages add column if not exists updated_at timestamptz;
drop policy if exists "authors update own messages" on public.messages;
create policy "authors update own messages" on public.messages
 for update to authenticated
 using (sender_id=auth.uid() and public.is_conversation_member(conversation_id))
 with check (sender_id=auth.uid() and public.is_conversation_member(conversation_id));
drop policy if exists "authors delete own messages" on public.messages;
create policy "authors delete own messages" on public.messages
 for delete to authenticated
 using (sender_id=auth.uid() and public.is_conversation_member(conversation_id));
grant update,delete on public.messages to authenticated;


-- Private image storage for chat attachments (maximum 5 MB).
insert into storage.buckets (id,name,public,file_size_limit,allowed_mime_types)
values ('chat-images','chat-images',false,5242880,array['image/jpeg','image/png','image/webp','image/gif'])
on conflict (id) do update set public=false,file_size_limit=5242880,allowed_mime_types=array['image/jpeg','image/png','image/webp','image/gif'];

drop policy if exists "conversation members upload chat images" on storage.objects;
create policy "conversation members upload chat images" on storage.objects
for insert to authenticated
with check (
 bucket_id='chat-images'
 and (storage.foldername(name))[1] ~* '^[0-9a-f-]{36}$'
 and (storage.foldername(name))[2]=auth.uid()::text
 and public.is_conversation_member(((storage.foldername(name))[1])::uuid)
);

drop policy if exists "conversation members read chat images" on storage.objects;
create policy "conversation members read chat images" on storage.objects
for select to authenticated
using (
 bucket_id='chat-images'
 and (storage.foldername(name))[1] ~* '^[0-9a-f-]{36}$'
 and public.is_conversation_member(((storage.foldername(name))[1])::uuid)
);

drop policy if exists "image owners delete own chat images" on storage.objects;
create policy "image owners delete own chat images" on storage.objects
for delete to authenticated
using (
 bucket_id='chat-images'
 and (storage.foldername(name))[2]=auth.uid()::text
 and (storage.foldername(name))[1] ~* '^[0-9a-f-]{36}$'
 and public.is_conversation_member(((storage.foldername(name))[1])::uuid)
);


-- Group owners can remove other members; the owner cannot remove themselves.
drop policy if exists "conversation creator removes group members" on public.conversation_members;
create policy "conversation creator removes group members" on public.conversation_members
for delete to authenticated
using (public.is_conversation_creator(conversation_id) and user_id <> auth.uid());
grant delete on public.conversation_members to authenticated;

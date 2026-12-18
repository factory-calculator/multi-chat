-- Multi Chat database setup. Run this entire file in Supabase SQL Editor.
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  username text unique not null,
  display_name text not null default 'User',
  created_at timestamptz not null default now()
);
create table if not exists public.chats (
  id uuid primary key default gen_random_uuid(),
  name text,
  is_group boolean not null default false,
  created_by uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);
create table if not exists public.chat_members (
  chat_id uuid not null references public.chats(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  joined_at timestamptz not null default now(),
  primary key(chat_id,user_id)
);
create table if not exists public.messages (
  id uuid primary key default gen_random_uuid(),
  chat_id uuid not null references public.chats(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  body text not null check(length(body) between 1 and 4000),
  created_at timestamptz not null default now()
);
create index if not exists messages_chat_created_idx on public.messages(chat_id,created_at);
create or replace function public.make_username(raw text, user_id uuid)
returns text language plpgsql immutable as $$
declare candidate text;
begin
 candidate := lower(regexp_replace(coalesce(raw,''),'[^a-zA-Z0-9_一-龯ぁ-んァ-ン]','','g'));
 if length(candidate)<3 then candidate := 'user_' || replace(user_id::text,'-',''); end if;
 return candidate;
end; $$;
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path=public as $$
declare base_name text; candidate text; suffix int:=0;
begin
 base_name := coalesce(new.raw_user_meta_data->>'display_name','User');
 candidate := public.make_username(base_name,new.id);
 while exists(select 1 from public.profiles where username=candidate) loop
   suffix:=suffix+1; candidate:=public.make_username(base_name,new.id)||suffix::text;
 end loop;
 insert into public.profiles(id,username,display_name) values(new.id,candidate,base_name);
 return new;
end; $$;
drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users for each row execute procedure public.handle_new_user();
alter table public.profiles enable row level security;
alter table public.chats enable row level security;
alter table public.chat_members enable row level security;
alter table public.messages enable row level security;
drop policy if exists "profiles readable to signed in users" on public.profiles;
create policy "profiles readable to signed in users" on public.profiles for select to authenticated using(true);
drop policy if exists "users update own profile" on public.profiles;
create policy "users update own profile" on public.profiles for update to authenticated using(id=auth.uid()) with check(id=auth.uid());
drop policy if exists "members read chats" on public.chats;
create policy "members read chats" on public.chats for select to authenticated using(exists(select 1 from public.chat_members m where m.chat_id=id and m.user_id=auth.uid()));
drop policy if exists "signed users create chats" on public.chats;
create policy "signed users create chats" on public.chats for insert to authenticated with check(created_by=auth.uid());
create or replace function public.is_chat_creator(target_chat uuid)
returns boolean language sql security definer set search_path=public
as 'select exists(select 1 from public.chats c where c.id = target_chat and c.created_by = auth.uid())';
drop policy if exists "members read membership" on public.chat_members;
create policy "members read membership" on public.chat_members for select to authenticated using(user_id=auth.uid());
drop policy if exists "creator adds chat members" on public.chat_members;
create policy "creator adds chat members" on public.chat_members for insert to authenticated with check(public.is_chat_creator(chat_id));
drop policy if exists "members read messages" on public.messages;
create policy "members read messages" on public.messages for select to authenticated using(exists(select 1 from public.chat_members m where m.chat_id=chat_id and m.user_id=auth.uid()));
drop policy if exists "members send messages" on public.messages;
create policy "members send messages" on public.messages for insert to authenticated with check(user_id=auth.uid() and exists(select 1 from public.chat_members m where m.chat_id=chat_id and m.user_id=auth.uid()));
grant usage on schema public to authenticated;
grant select,update on public.profiles to authenticated;
grant select,insert on public.chats to authenticated;
grant select,insert on public.chat_members to authenticated;
grant select,insert on public.messages to authenticated;

-- ============================================================
-- codoc-mcp-server · Database Schema
-- Run this in your Supabase project's SQL Editor (one-time).
-- All tables + RLS policies + apply_token RPC.
-- ============================================================

create extension if not exists pgcrypto;

-- ============ documents ============
create table if not exists documents (
  id text primary key,                  -- short slug, used as page_id
  owner_token_id uuid,
  title text not null,
  surge_domain text not null,
  current_version_id bigint,
  parent_doc_id text references documents(id),
  derivation_type text default 'original',
  derivation_parameters jsonb,
  auto_sync_enabled boolean default false,
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);

-- ============ versions ============
create table if not exists versions (
  id bigint generated always as identity primary key,
  document_id text not null references documents(id) on delete cascade,
  version_no int not null,
  html text not null,
  change_summary text,
  based_on_thread_ids bigint[],
  actor_token_id uuid,
  created_at timestamptz default now(),
  unique (document_id, version_no)
);

-- ============ comments ============
create table if not exists comments (
  id bigint generated always as identity primary key,
  page_id text not null,               -- references documents.id (logical FK)
  quote text,
  prefix text,
  suffix text,
  block_id text,
  author text not null,
  author_type text default 'user' check (author_type in ('user','visitor','ai_agent')),
  thread_state text default 'open' check (thread_state in ('open','adopted','rejected','archived')),
  conclusion jsonb,
  body text not null,
  status text default 'open',          -- legacy: open / resolved / cancelled
  suggestion_metadata jsonb,
  correlation_id uuid,
  actor_token_id uuid,
  parent_id bigint references comments(id) on delete cascade,
  created_at timestamptz default now()
);
create index if not exists idx_comments_page on comments(page_id, created_at);

alter table comments enable row level security;
drop policy if exists "read all"   on comments;
drop policy if exists "insert all" on comments;
drop policy if exists "update all" on comments;
drop policy if exists "delete all" on comments;
create policy "read all"   on comments for select using (true);
create policy "insert all" on comments for insert with check (true);
create policy "update all" on comments for update using (true) with check (true);
create policy "delete all" on comments for delete using (true);

-- ============ api_tokens ============
create table if not exists api_tokens (
  id uuid primary key default gen_random_uuid(),
  token_hash text unique not null,
  token_prefix text,
  owner_email text not null,
  capabilities text[] default array['read'],
  metadata jsonb,
  created_at timestamptz default now(),
  last_used_at timestamptz,
  revoked_at timestamptz
);

-- api_tokens stays locked down (no RLS open to anon) — only service role can read/write.
alter table api_tokens enable row level security;

-- ============ apply_token RPC ============
-- Called by anon (from the public token-application page).
-- Validates email format, rate-limits, generates a cdc_xxx token,
-- stores its hash, returns the plaintext token (once).
create or replace function apply_token(email text, use_case text default null)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  rate_count int;
  raw_token text;
  hash_hex text;
begin
  if email is null or not (email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$') then
    return jsonb_build_object('error', '请填一个有效的邮箱地址 / Please provide a valid email');
  end if;
  select count(*) into rate_count from api_tokens
   where owner_email = email and created_at > now() - interval '1 hour';
  if rate_count >= 3 then
    return jsonb_build_object('error', '同一邮箱 1 小时内已申请过 3 次 / Rate limit: 3 per email per hour');
  end if;
  raw_token := 'cdc_' || translate(encode(extensions.gen_random_bytes(24),'base64'),'+/','AB');
  raw_token := substring(raw_token from 1 for 36);
  hash_hex := encode(extensions.digest(raw_token,'sha256'),'hex');
  insert into api_tokens (token_hash, token_prefix, owner_email, capabilities, metadata)
  values (hash_hex, substring(raw_token from 1 for 12), email,
          array['read','execute','suggest'],
          jsonb_build_object('use_case', use_case, 'applied_from', 'codoc-apply'));
  return jsonb_build_object('ok', true, 'token', raw_token,
                            'message', 'Token issued; save it now — shown only once.');
end;
$$;

grant execute on function apply_token(text,text) to anon;
revoke execute on function apply_token(text,text) from public;

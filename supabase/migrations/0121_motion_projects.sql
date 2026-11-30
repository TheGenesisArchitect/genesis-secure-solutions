-- Genovus Motion project registry: one row per production, shared by the Data Center and the Genovus Motion studio.
-- A project can be created from either place; the app frames it (stages, gates, services, folders, ledger tag) at
-- creation, so every part of the ecosystem that will serve it knows it exists. It appears in Genovus Motion once
-- launched. Staff only; every change is sealed in the audit log under the Genovus house account (studio_log).

create table if not exists motion_projects (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique check (slug ~ '^[a-z0-9][a-z0-9-]{1,40}$'),
  title text not null check (length(title) between 2 and 120),
  client text check (client is null or length(client) <= 120),
  kind text not null default 'animation' check (kind in ('animation', 'series', 'trailer', 'short', 'feature-post', 'musical', 'commercial', 'rnd')),
  logline text check (logline is null or length(logline) <= 600),
  status text not null default 'intake' check (status in ('intake', 'scoping', 'launched', 'production', 'delivered', 'paused', 'archived')),
  sort int not null default 0,
  runtime_s int check (runtime_s is null or runtime_s between 1 and 36000),
  deadline date,
  budget_cap_usd numeric(10, 2) check (budget_cap_usd is null or budget_cap_usd >= 0),
  created_from text not null default 'datacenter' check (created_from in ('datacenter', 'motion', 'import')),
  frame jsonb not null default '{}'::jsonb,      -- stages, gates, services, folders, ledger tag: filled in at creation
  progress jsonb not null default '{}'::jsonb,   -- stage key -> done | in_progress | next; gate -> approved | open
  created_by uuid references auth.users on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  launched_at timestamptz,
  archived_at timestamptz
);
create index if not exists motion_projects_status on motion_projects (status, sort);
alter table motion_projects enable row level security;
drop policy if exists r on motion_projects;
create policy r on motion_projects for select to authenticated using ((select is_staff()));

-- Create a project (from the Data Center or Genovus Motion). The frame is built by the app and stored as given.
create or replace function motion_project_create(p_slug text, p_title text, p_client text, p_kind text, p_logline text,
  p_runtime_s int, p_deadline date, p_budget numeric, p_from text, p_frame jsonb, p_progress jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid; v_sort int;
begin
  if not (select is_staff()) then raise exception 'staff only'; end if;
  if exists (select 1 from motion_projects where slug = p_slug) then raise exception 'a project called % already exists', p_slug; end if;
  select coalesce(min(sort), 0) - 10 into v_sort from motion_projects;
  insert into motion_projects (slug, title, client, kind, logline, runtime_s, deadline, budget_cap_usd, created_from, frame, progress, sort, created_by)
  values (p_slug, trim(p_title), nullif(trim(p_client), ''), p_kind, nullif(trim(p_logline), ''), p_runtime_s, p_deadline, p_budget,
          p_from, coalesce(p_frame, '{}'::jsonb), coalesce(p_progress, '{}'::jsonb), v_sort, auth.uid())
  returning id into v_id;
  perform studio_log('motion.project.create', p_title, null, jsonb_build_object('slug', p_slug, 'kind', p_kind, 'from', p_from));
  return v_id;
end $$;

-- Move a project along its life: intake -> scoping -> launched -> production -> delivered; paused and archived aside.
create or replace function motion_project_set_status(p_slug text, p_status text)
returns void language plpgsql security definer set search_path = public as $$
declare p motion_projects;
begin
  if not (select is_staff()) then raise exception 'staff only'; end if;
  select * into p from motion_projects where slug = p_slug for update;
  if p.id is null then raise exception 'project not found'; end if;
  if p_status not in ('intake', 'scoping', 'launched', 'production', 'delivered', 'paused', 'archived') then raise exception 'unknown status %', p_status; end if;
  update motion_projects set status = p_status, updated_at = now(),
    launched_at = case when p_status in ('launched', 'production', 'delivered') then coalesce(launched_at, now()) else launched_at end,
    archived_at = case when p_status = 'archived' then now() else null end
  where id = p.id;
  perform studio_log('motion.project.status', p.title, jsonb_build_object('status', p.status), jsonb_build_object('status', p_status));
end $$;

-- Mark a stage or gate (progress check), or edit the editable fields.
create or replace function motion_project_update(p_slug text, p_patch jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare p motion_projects;
begin
  if not (select is_staff()) then raise exception 'staff only'; end if;
  select * into p from motion_projects where slug = p_slug for update;
  if p.id is null then raise exception 'project not found'; end if;
  update motion_projects set
    title = coalesce(nullif(trim(p_patch->>'title'), ''), title),
    client = case when p_patch ? 'client' then nullif(trim(p_patch->>'client'), '') else client end,
    logline = case when p_patch ? 'logline' then nullif(trim(p_patch->>'logline'), '') else logline end,
    deadline = case when p_patch ? 'deadline' then nullif(p_patch->>'deadline', '')::date else deadline end,
    budget_cap_usd = case when p_patch ? 'budget_cap_usd' then nullif(p_patch->>'budget_cap_usd', '')::numeric else budget_cap_usd end,
    progress = case when p_patch ? 'progress' then progress || (p_patch->'progress') else progress end,
    updated_at = now()
  where id = p.id;
  perform studio_log('motion.project.update', p.title, null, p_patch - 'logline');
end $$;

-- Organize: put the projects in the given order (the drawer's up/down moves).
create or replace function motion_project_reorder(p_slugs text[])
returns void language plpgsql security definer set search_path = public as $$
begin
  if not (select is_staff()) then raise exception 'staff only'; end if;
  update motion_projects m set sort = o.i * 10 from unnest(p_slugs) with ordinality as o(slug, i) where m.slug = o.slug;
end $$;

revoke execute on function motion_project_create(text, text, text, text, text, int, date, numeric, text, jsonb, jsonb), motion_project_set_status(text, text),
  motion_project_update(text, jsonb), motion_project_reorder(text[]) from public, anon;
grant execute on function motion_project_create(text, text, text, text, text, int, date, numeric, text, jsonb, jsonb), motion_project_set_status(text, text),
  motion_project_update(text, jsonb), motion_project_reorder(text[]) to authenticated;

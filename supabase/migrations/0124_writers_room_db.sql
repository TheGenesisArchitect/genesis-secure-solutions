-- Writer's Room moves into the database (operator 2026-12-29: "move it into the database but build the infrastructure
-- for paid service we can simply turn on"). Room media and manifests stay in private Blob; every RECORD the platform
-- writes (accounts, email pointers, jobs, direction, shares, fix plans, cost and ear reports) lives in writers_records,
-- written with optimistic concurrency (version) exactly as the Blob ETag did. lib/writers-store.ts routes by key;
-- WRITERS_STORE = blob | dual | db decides the cutover (dual: database first, Blob fallback + mirror).
-- Tenancy: a writer account (20-char account_id) is the Writer's Room tenant; every row carries it where it has one.
-- Server code reads and writes with the service role; staff may read; writers never read these tables directly.
-- Tenancy (platform rule: every table carries tenant_id): the Writer's Room runs under Genovus's internal tenant
-- (slug 'genovus'); every row's tenant_id defaults to it through writers_tenant(). Each writer's own workspace inside it
-- is account_id. A writer organisation that later becomes its own tenant is a data update, not a schema change.
-- Safe to run twice.

create or replace function writers_tenant() returns uuid language sql stable security definer set search_path = public as $$
  select id from tenants where slug = 'genovus' limit 1
$$;
do $$ begin
  if writers_tenant() is null then raise exception 'writers_tenant(): the genovus internal tenant is missing'; end if;
end $$;

create table if not exists writers_records (
  tenant_id uuid not null default writers_tenant() references tenants on delete restrict,
  key text primary key check (key ~ '^writers/[A-Za-z0-9._/-]{1,240}$'),
  kind text not null,                               -- account | email | job | direction | shares | fix | costs | ear | doc
  account_id text check (account_id is null or account_id ~ '^[a-z0-9]{20}$'),
  job_id text check (job_id is null or job_id ~ '^[a-z0-9]{16}$'),
  doc jsonb not null,
  version bigint not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists writers_records_kind on writers_records (kind);
create index if not exists writers_records_account on writers_records (account_id) where account_id is not null;
create index if not exists writers_records_job on writers_records (job_id) where job_id is not null;
create index if not exists writers_records_tenant on writers_records (tenant_id);
alter table writers_records enable row level security;
drop policy if exists r on writers_records;
create policy r on writers_records for select to authenticated using ((select is_staff()));

-- Read models for the Enterprise universe and Helix (views over the records; writes never go through them).
create or replace view writers_accounts_v with (security_invoker = true) as
  select r.tenant_id, r.account_id,
         r.doc->>'plan' as plan,
         (r.doc->>'quota')::int as quota,
         jsonb_array_length(coalesce(r.doc->'projects', '[]'::jsonb)) as projects,
         (r.doc->>'createdAt')::timestamptz as created_at,
         r.updated_at
    from writers_records r where r.kind = 'account';

create or replace view writers_projects_v with (security_invoker = true) as
  select r.tenant_id, r.account_id,
         p->>'projectId' as project_id,
         p->>'title' as title,
         p->>'format' as format,
         p->>'status' as status,
         p->>'roomId' as room_id,
         p->>'jobId' as job_id,
         (p->>'releasedAt')::timestamptz as released_at,
         (p->>'createdAt')::timestamptz as created_at
    from writers_records r, jsonb_array_elements(coalesce(r.doc->'projects', '[]'::jsonb)) p
   where r.kind = 'account';

create or replace view writers_jobs_v with (security_invoker = true) as
  select r.tenant_id, r.job_id,
         r.doc->>'accountId' as account_id,
         r.doc->>'projectId' as project_id,
         r.doc->>'status' as status,
         coalesce((r.doc->>'attempt')::int, 0) as attempt,
         (r.doc->'lease'->>'until')::timestamptz as lease_until,
         r.doc->>'roomId' as room_id,
         r.doc->>'verdict' as verdict,
         (r.doc->>'createdAt')::timestamptz as created_at,
         r.updated_at
    from writers_records r where r.kind = 'job';

-- Teams (operator 2026-12-29): Writer (owner), Co-writer, Producer, Reviewer. Only the writer requests changes or
-- starts a script. room_id null = the whole workspace; set = one room only (a reviewer of one script).
create table if not exists writers_members (
  tenant_id uuid not null default writers_tenant() references tenants on delete restrict,
  id uuid primary key default gen_random_uuid(),
  account_id text not null check (account_id ~ '^[a-z0-9]{20}$'),
  email_hash text not null check (email_hash ~ '^[a-f0-9]{64}$'),
  name text,
  role text not null check (role in ('owner', 'cowriter', 'producer', 'reviewer')),
  room_id text check (room_id is null or room_id ~ '^[a-z0-9]{10,32}$'),
  invited_by text,
  status text not null default 'invited' check (status in ('invited', 'active', 'removed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists writers_members_one on writers_members (account_id, email_hash, coalesce(room_id, ''));
create index if not exists writers_members_tenant on writers_members (tenant_id);
alter table writers_members enable row level security;
drop policy if exists r on writers_members;
create policy r on writers_members for select to authenticated using ((select is_staff()));

-- Quotes: price and promised time at upload; cost_basis is internal (staff only, never shown to a writer).
create table if not exists writers_quotes (
  tenant_id uuid not null default writers_tenant() references tenants on delete restrict,
  id uuid primary key default gen_random_uuid(),
  account_id text check (account_id is null or account_id ~ '^[a-z0-9]{20}$'),
  project_id text check (project_id is null or project_id ~ '^[a-z0-9]{16}$'),
  job_id text check (job_id is null or job_id ~ '^[a-z0-9]{16}$'),
  inputs jsonb not null,                 -- pages, roles, narration, format, priority
  price_cents int not null check (price_cents >= 0),
  billed_cents int not null default 0 check (billed_cents >= 0),   -- 0 while the pilot is free
  eta_minutes int not null check (eta_minutes > 0),
  cost_basis jsonb not null,             -- internal: credits, gpu, cpu, llm, review, storage (estimated)
  rates_version text not null,           -- which private rate card produced it
  status text not null default 'quoted' check (status in ('quoted', 'accepted', 'superseded', 'expired')),
  actual jsonb,                          -- filled when the job lands: real cost and minutes
  created_at timestamptz not null default now(),
  accepted_at timestamptz
);
create index if not exists writers_quotes_job on writers_quotes (job_id) where job_id is not null;
create index if not exists writers_quotes_tenant on writers_quotes (tenant_id);
alter table writers_quotes enable row level security;
drop policy if exists r on writers_quotes;
create policy r on writers_quotes for select to authenticated using ((select is_staff()));

-- Plans and what each account is entitled to. Paid service is built in and switched off (WRITERS_BILLING=off):
-- with billing off every room is granted by the pilot entitlement and nothing is charged.
create table if not exists writers_entitlements (
  tenant_id uuid not null default writers_tenant() references tenants on delete restrict,
  id uuid primary key default gen_random_uuid(),
  account_id text not null check (account_id ~ '^[a-z0-9]{20}$'),
  plan text not null check (plan in ('pilot', 'entry', 'writer', 'studio', 'production')),
  rooms int not null check (rooms >= 0),
  seats int not null default 1 check (seats >= 1),
  source text not null check (source in ('pilot', 'payment', 'staff_grant')),
  payment_id uuid,
  starts_at timestamptz not null default now(),
  ends_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists writers_entitlements_account on writers_entitlements (account_id);
create index if not exists writers_entitlements_tenant on writers_entitlements (tenant_id);
alter table writers_entitlements enable row level security;
drop policy if exists r on writers_entitlements;
create policy r on writers_entitlements for select to authenticated using ((select is_staff()));

create table if not exists writers_payments (
  tenant_id uuid not null default writers_tenant() references tenants on delete restrict,
  id uuid primary key default gen_random_uuid(),
  account_id text not null check (account_id ~ '^[a-z0-9]{20}$'),
  quote_id uuid references writers_quotes on delete set null,
  provider text not null default 'stripe',
  provider_ref text unique,              -- checkout session / payment intent id
  amount_cents int not null check (amount_cents >= 0),
  currency text not null default 'usd',
  status text not null default 'pending' check (status in ('pending', 'paid', 'refunded', 'failed', 'void')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists writers_payments_tenant on writers_payments (tenant_id);
alter table writers_payments enable row level security;
drop policy if exists r on writers_payments;
create policy r on writers_payments for select to authenticated using ((select is_staff()));

-- Every machine a job used (Data Center capture): cloud CPU worker, GPU job pod, serverless review, or the desktop
-- fallback. The Enterprise view reads throughput and cost from here, so capacity is measured before it is bought.
create table if not exists writers_compute_runs (
  tenant_id uuid not null default writers_tenant() references tenants on delete restrict,
  id uuid primary key default gen_random_uuid(),
  job_id text check (job_id is null or job_id ~ '^[a-z0-9]{16}$'),
  attempt int,
  machine text not null check (machine in ('cpu_pod', 'gpu_pod', 'serverless_gpu', 'serverless_cpu', 'desktop', 'laptop')),
  provider text not null default 'runpod',
  provider_ref text,                     -- pod or endpoint id
  hardware text,                         -- e.g. 'cpu3c 8 vCPU', 'NVIDIA A40'
  stage text,                            -- voice | assemble | package | review | full
  usd_hr numeric(8, 4),
  started_at timestamptz,
  ended_at timestamptz,
  seconds int,
  usd numeric(10, 4),
  voice_credits int,                     -- hosted voice credits spent on this run
  voice_lines int,
  voice_concurrency int,                 -- provider slots this run held (Runway: 5 per account)
  outcome text check (outcome in ('ok', 'failed', 'held', 'aborted')),
  created_at timestamptz not null default now()
);
create index if not exists writers_compute_runs_job on writers_compute_runs (job_id);
create index if not exists writers_compute_runs_time on writers_compute_runs (started_at desc);
create index if not exists writers_compute_runs_tenant on writers_compute_runs (tenant_id);
alter table writers_compute_runs enable row level security;
drop policy if exists r on writers_compute_runs;
create policy r on writers_compute_runs for select to authenticated using ((select is_staff()));

-- The dispatcher's own state: one row per dispatch decision (queue depth, what it launched or why it waited).
create table if not exists writers_dispatch_log (
  tenant_id uuid not null default writers_tenant() references tenants on delete restrict,
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  queued int not null default 0,
  running int not null default 0,
  action text not null check (action in ('launch', 'wait', 'skip', 'reap', 'error')),
  job_id text,
  reason text,
  detail jsonb
);
create index if not exists writers_dispatch_log_at on writers_dispatch_log (at desc);
create index if not exists writers_dispatch_log_tenant on writers_dispatch_log (tenant_id);
alter table writers_dispatch_log enable row level security;
drop policy if exists r on writers_dispatch_log;
create policy r on writers_dispatch_log for select to authenticated using ((select is_staff()));

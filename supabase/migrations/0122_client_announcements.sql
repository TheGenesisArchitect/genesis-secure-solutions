-- Client announcements ("What's New" for one agency): the dashboard card that matches a branded announcement email
-- (template client_announcement, lib/email-announcement.ts). Written when the email is scheduled; the newest unread
-- one shows on the agency's Home page until the owner closes it (seen_at).
create table if not exists client_announcements (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  eyebrow text not null,
  headline text not null,
  note text not null,
  stats jsonb not null default '[]',      -- [{ v, l }]
  items_title text,
  items jsonb not null default '[]',      -- [{ label, blurb }]
  cta_label text not null default 'Open your dashboard',
  cta_path text not null default '',      -- under /app/<slug>, e.g. '/calendar'
  outbox_id bigint,
  created_by text,
  created_at timestamptz not null default now(),
  seen_at timestamptz,
  is_sample boolean not null default false
);
create index if not exists client_announcements_tenant on client_announcements (tenant_id, created_at desc);
alter table client_announcements enable row level security;
drop policy if exists r on client_announcements;
create policy r on client_announcements for select to authenticated using (is_staff() or is_member(tenant_id));

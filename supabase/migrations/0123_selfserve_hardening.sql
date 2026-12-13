-- Self-serve hardening (before writers can sign themselves up).
-- Writer sign-up gives any email a signed-in session, so functions that only checked "signed in" must now check
-- who is asking. Bodies are unchanged; each gains a guard. Callers that run as service_role (auth.uid() is null)
-- and SECURITY DEFINER callers already gated to staff keep working exactly as before.

-- Monthly Places API spend: staff and service only.
create or replace function places_month_cents()
returns numeric language plpgsql stable security definer set search_path = public as $$
begin
  if auth.uid() is not null and not is_staff() then raise exception 'not allowed'; end if;
  return (select coalesce(sum(cost_cents), 0) from places_usage where day >= date_trunc('month', current_date));
end $$;

-- Monthly Studio / GPU spend: staff and service only (studio_reserve* callers are already staff-gated).
create or replace function studio_spent_cents()
returns int language plpgsql stable security definer set search_path = public as $$
begin
  if auth.uid() is not null and not is_staff() then raise exception 'not allowed'; end if;
  return (select coalesce(sum(cost_cents), 0)::int from (
    select cost_cents, created_at from studio_refs where status <> 'failed'
    union all select cost_cents, created_at from studio_takes where status <> 'failed'
    union all select court_cost_cents, coalesce(court_at, created_at) from studio_takes where court_cost_cents > 0
    union all select cost_cents, created_at from studio_art where status <> 'failed'
    union all select cost_cents, created_at from studio_voice_clips where status <> 'failed'
    union all select cost_cents, created_at from unedit_vlogs where cost_cents > 0
    union all select cost_cents, created_at from newsroom_runs where cost_cents > 0
  ) g where (created_at at time zone 'America/New_York') >= date_trunc('month', now() at time zone 'America/New_York'));
end $$;

-- An agency's timezone: its own members, staff and service only.
create or replace function tenant_tz(p_tenant uuid)
returns text language plpgsql stable security definer set search_path = public as $$
begin
  if auth.uid() is not null and not is_staff() and not is_member(p_tenant) then raise exception 'not allowed'; end if;
  return coalesce((select timezone from agency_profiles where tenant_id = p_tenant), 'America/New_York');
end $$;

-- Push alerts: a signed-in user may (re)register an endpoint only if it is new or already theirs.
create or replace function push_subscribe(p_endpoint text, p_p256dh text, p_auth text, p_device text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'sign in first'; end if;
  if p_endpoint !~ '^https://' then raise exception 'not a push endpoint'; end if;
  if exists (select 1 from push_subscriptions where endpoint = p_endpoint and user_id <> auth.uid()) then
    raise exception 'endpoint belongs to another user';
  end if;
  insert into push_subscriptions (user_id, endpoint, p256dh, auth, device)
  values (auth.uid(), p_endpoint, p_p256dh, p_auth, nullif(left(coalesce(p_device, ''), 120), ''))
  on conflict (endpoint) do update set p256dh = excluded.p256dh, auth = excluded.auth, device = excluded.device, failures = 0
  where push_subscriptions.user_id = auth.uid();
end $$;

-- Grants are unchanged by create or replace; restated for the record.
revoke execute on function places_month_cents() from public, anon;
revoke execute on function studio_spent_cents() from public, anon;
revoke execute on function push_subscribe(text, text, text, text) from public, anon;

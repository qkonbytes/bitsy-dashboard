-- Bitsy Auto control plane: core schema
-- All access is server-side (Cloudflare gateway + Bitsy Dashboard server) with the secret key.
-- RLS is on everywhere with no policies, so the public/anon keys can read nothing.

create extension if not exists pg_cron;

create or replace function public.sast_today() returns date
language sql stable set search_path = '' as $$ select (now() at time zone 'Africa/Johannesburg')::date $$;

create or replace function public.touch_updated_at() returns trigger
language plpgsql set search_path = '' as $$ begin new.updated_at := now(); return new; end $$;

-- ---------- plans (templates) ----------
create table public.plans (
  id text primary key,
  name text not null,
  api_calls integer not null check (api_calls >= 0),
  vin_calls integer not null default 0 check (vin_calls >= 0),
  api_rate numeric(12,4) check (api_rate >= 0),
  vin_rate numeric(12,4) check (vin_rate >= 0),
  api_oob_rate numeric(12,4) check (api_oob_rate >= 0),
  vin_oob_rate numeric(12,4) check (vin_oob_rate >= 0),
  max_brands integer check (max_brands is null or max_brands >= 0),
  active boolean not null default true,
  created_at timestamptz not null default now()
);
comment on table public.plans is 'Plan templates. Choosing a plan copies its values into customer_settings; customers can then be adjusted individually.';

-- ---------- partners ----------
create table public.partners (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  contact_email text,
  scope text not null default 'referred' check (scope in ('referred','all')),
  visibility jsonb not null default '{"calls":true,"projection":true,"customers":true,"customer_list":true,"brands":true,"endpoints":false,"errors":false}',
  created_at timestamptz not null default now()
);
create table public.partner_members (
  partner_id uuid not null references public.partners on delete cascade,
  user_id uuid not null,
  email text,
  created_at timestamptz not null default now(),
  primary key (partner_id, user_id)
);
comment on column public.partner_members.user_id is 'auth.users.id in the Bitsy Dashboard (main login) project.';

-- ---------- customers ----------
create table public.customers (
  id uuid primary key,
  name text not null,
  status text not null default 'trial' check (status in ('trial','active','suspended','cancelled')),
  plan_id text references public.plans,
  partner_id uuid references public.partners on delete set null,
  started_on date not null default public.sast_today(),
  cycle_anchor_day smallint not null check (cycle_anchor_day between 1 and 31),
  technical_email text,
  client_project_ref text,
  test_mode boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
comment on column public.customers.id is 'Same UUID as Clients.id in the Bitsy Dashboard project; used by Bitsy Billing and Zoho mapping.';
comment on column public.customers.cycle_anchor_day is 'Day of month each billing cycle starts (defaults to the start date). Months without that day start on their last day.';
comment on column public.customers.client_project_ref is 'Supabase project ref of the client''s own project (e.g. CentParts), if any.';
create index on public.customers (partner_id);

create or replace function public.customers_defaults() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.cycle_anchor_day is null then new.cycle_anchor_day := extract(day from new.started_on); end if;
  return new;
end $$;
create trigger customers_defaults before insert on public.customers for each row execute function public.customers_defaults();
create trigger customers_touch before update on public.customers for each row execute function public.touch_updated_at();

-- ---------- per-customer allowances and rates (history kept) ----------
create table public.customer_settings (
  id bigint generated always as identity primary key,
  customer_id uuid not null references public.customers on delete cascade,
  effective_from timestamptz not null default now(),
  api_calls integer not null check (api_calls >= 0),
  vin_calls integer not null default 0 check (vin_calls >= 0),
  api_rate numeric(12,4) not null default 0 check (api_rate >= 0),
  vin_rate numeric(12,4) not null default 0 check (vin_rate >= 0),
  api_oob_rate numeric(12,4) not null default 0 check (api_oob_rate >= 0),
  vin_oob_rate numeric(12,4) not null default 0 check (vin_oob_rate >= 0),
  api_over_limit text not null default 'bill' check (api_over_limit in ('block','bill','alert')),
  vin_over_limit text not null default 'bill' check (vin_over_limit in ('block','bill','alert')),
  alert_pct smallint not null default 80 check (alert_pct between 1 and 100),
  changed_by uuid,
  note text,
  created_at timestamptz not null default now()
);
comment on column public.customer_settings.api_over_limit is 'At the allowance: block = refuse the call; bill = allow and charge the out-of-bundle rate; alert = allow, record as out of bundle, charge nothing.';
create index on public.customer_settings (customer_id, effective_from desc);

create view public.current_customer_settings with (security_invoker = true) as
  select distinct on (customer_id) * from public.customer_settings
  where effective_from <= now() order by customer_id, effective_from desc;

-- ---------- brands ----------
create table public.brands (
  name text primary key,
  tecdoc_brand text,
  active boolean not null default true,
  created_at timestamptz not null default now()
);
create table public.customer_brands (
  customer_id uuid not null references public.customers on delete cascade,
  brand text not null references public.brands on update cascade on delete cascade,
  added_at timestamptz not null default now(),
  primary key (customer_id, brand)
);
comment on table public.customer_brands is 'Brands a customer may request fitment data for. The gateway refuses other brands before calling TecDoc.';

-- ---------- API keys ----------
create table public.api_keys (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null references public.customers on delete cascade,
  key_prefix text not null,
  key_hash text not null unique,
  label text,
  created_at timestamptz not null default now(),
  revoked_at timestamptz,
  last_used_at timestamptz
);
comment on column public.api_keys.key_hash is 'Hex SHA-256 of the full key. The key itself is shown once and never stored.';
create index on public.api_keys (customer_id);

-- ---------- billing cycles (live counters + locked totals) ----------
create table public.billing_cycles (
  id bigint generated always as identity primary key,
  customer_id uuid not null references public.customers on delete cascade,
  cycle_start date not null,
  cycle_end date not null,
  status text not null default 'open' check (status in ('open','closed','exported')),
  api_allowance integer not null,
  vin_allowance integer not null,
  api_rate numeric(12,4) not null,
  vin_rate numeric(12,4) not null,
  api_oob_rate numeric(12,4) not null,
  vin_oob_rate numeric(12,4) not null,
  api_over_limit text not null,
  vin_over_limit text not null,
  api_calls integer not null default 0,
  vin_calls integer not null default 0,
  api_oob_calls integer not null default 0,
  vin_oob_calls integer not null default 0,
  blocked_calls integer not null default 0,
  denied_brand_calls integer not null default 0,
  api_amount numeric(14,2),
  vin_amount numeric(14,2),
  api_oob_amount numeric(14,2),
  vin_oob_amount numeric(14,2),
  total_amount numeric(14,2),
  currency text not null default 'ZAR',
  closed_at timestamptz,
  exported_at timestamptz,
  billing_ref text,
  unique (customer_id, cycle_start),
  check (cycle_end >= cycle_start)
);
comment on table public.billing_cycles is 'One row per customer per billing cycle. Counters are updated on every call; amounts are locked when the cycle closes. Bitsy Billing reads closed cycles and marks them exported.';
comment on column public.billing_cycles.api_calls is 'All counted API calls, in and out of bundle. api_oob_calls is the out-of-bundle part.';
create index on public.billing_cycles (status, cycle_end);

-- ---------- raw calls: 30+ days, partitioned by UTC day ----------
create sequence public.usage_events_id_seq;
create table public.usage_events (
  id bigint not null default nextval('public.usage_events_id_seq'),
  occurred_at timestamptz not null default now(),
  customer_id uuid,
  cycle_id bigint,
  key_id uuid,
  request_id text,
  endpoint text not null,
  kind text not null check (kind in ('api','vin')),
  brand text,
  outcome text not null check (outcome in ('in_bundle','out_of_bundle','blocked','denied_brand','error')),
  status_code smallint,
  latency_ms integer,
  error_message text,
  primary key (occurred_at, id)
) partition by range (occurred_at);
alter sequence public.usage_events_id_seq owned by public.usage_events.id;
create table public.usage_events_default partition of public.usage_events default;
create index on public.usage_events (customer_id, occurred_at desc);
create index on public.usage_events (occurred_at desc) where status_code >= 400 or outcome in ('blocked','denied_brand','error');
comment on table public.usage_events is 'One row per gateway request. Kept at least 30 days; older days survive as usage_daily summaries.';

-- ---------- daily summaries (kept forever) ----------
create table public.usage_daily (
  day date not null,
  customer_id uuid not null references public.customers on delete cascade,
  endpoint text not null,
  kind text not null,
  brand text not null default '',
  calls integer not null default 0,
  in_bundle integer not null default 0,
  out_of_bundle integer not null default 0,
  blocked integer not null default 0,
  denied_brand integer not null default 0,
  errors integer not null default 0,
  primary key (day, customer_id, endpoint, brand)
);
comment on table public.usage_daily is 'Per customer, day (SAST), endpoint and brand. calls = counted calls (in + out of bundle).';
create index on public.usage_daily (customer_id, day);

create table public.rollup_log (
  day date primary key,
  rolled_at timestamptz not null default now(),
  final boolean not null default false
);

-- ---------- audit ----------
create table public.audit_log (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  actor_user_id uuid,
  actor_email text,
  action text not null,
  entity text not null,
  entity_id text,
  before jsonb,
  after jsonb
);
create index on public.audit_log (entity, entity_id, at desc);

-- ---------- RLS: on, no policies ----------
do $$ declare t text; begin
  foreach t in array array['plans','partners','partner_members','customers','customer_settings','brands','customer_brands','api_keys','billing_cycles','usage_events','usage_daily','rollup_log','audit_log','usage_events_default'] loop
    execute format('alter table public.%I enable row level security', t);
  end loop;
end $$;
revoke all on public.current_customer_settings from anon, authenticated;

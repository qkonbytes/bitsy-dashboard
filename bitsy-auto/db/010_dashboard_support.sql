-- What the Bitsy Dashboard (Vercel) needs: team roles, platform settings, and summaries computed in the database.
-- Logins live in the Bitsy Dashboard project; user_id columns hold its auth.users ids.

create table public.staff_members (
  user_id uuid primary key,
  email text not null,
  name text,
  role text not null default 'admin' check (role in ('owner','admin','viewer')),
  created_at timestamptz not null default now()
);
comment on table public.staff_members is 'Q-KON Bytes team with access to Bitsy Auto. Owners/admins manage; viewers read only.';

create table public.platform_settings (
  id boolean primary key default true check (id),
  company text not null default 'Q-KON Bytes',
  monthly_allowance integer not null default 1500000 check (monthly_allowance > 0),
  alert_pct smallint not null default 80 check (alert_pct between 1 and 100),
  alert_email text,
  updated_at timestamptz not null default now()
);
insert into public.platform_settings default values;

alter table public.staff_members enable row level security;
alter table public.platform_settings enable row level security;

-- Calls and errors per SAST day (usage_daily is refreshed every 15 minutes).
create or replace function public.dash_series(p_from date, p_to date, p_customers uuid[] default null, p_endpoint text default null)
returns table (day date, calls bigint, vin_calls bigint, errors bigint)
language sql stable set search_path = '' as $$
  select d::date, coalesce(sum(u.calls),0), coalesce(sum(u.calls) filter (where u.kind = 'vin'),0), coalesce(sum(u.errors),0)
  from generate_series(p_from, p_to, interval '1 day') d
  left join public.usage_daily u on u.day = d::date
    and (p_customers is null or u.customer_id = any(p_customers))
    and (p_endpoint is null or u.endpoint = p_endpoint)
  group by d order by d;
$$;

create or replace function public.dash_breakdown(p_from date, p_to date, p_customers uuid[] default null, p_endpoint text default null)
returns jsonb language sql stable set search_path = '' as $$
  with u as (
    select * from public.usage_daily
    where day between p_from and p_to
      and (p_customers is null or customer_id = any(p_customers))
      and (p_endpoint is null or endpoint = p_endpoint)
  )
  select jsonb_build_object(
    'endpoints', coalesce((select jsonb_agg(x order by x.calls desc) from
       (select endpoint, kind, sum(calls) calls, sum(errors) errors from u group by endpoint, kind) x), '[]'),
    'brands', coalesce((select jsonb_agg(x order by x.calls desc) from
       (select brand, sum(calls) calls from u where brand <> '' group by brand order by sum(calls) desc limit 20) x), '[]'),
    'customers', coalesce((select jsonb_agg(x order by x.calls desc) from
       (select customer_id, sum(calls) calls, sum(calls) filter (where kind = 'vin') vin_calls, sum(errors) errors
        from u group by customer_id) x), '[]'));
$$;

-- One row per customer with its current package, any scheduled change and the open billing cycle.
create view public.v_customer_overview with (security_invoker = true) as
  select c.id, c.name, c.status, c.partner_id, c.started_on, c.cycle_anchor_day, c.technical_email, c.test_mode, c.created_at,
         s.plan_id, p.name as plan_name, s.extra_brand_blocks, s.monthly_fee, s.max_brands, s.api_calls as api_allowance,
         s.vin_calls as vin_cap, s.vin_rate, s.api_oob_rate, s.api_over_limit,
         (select to_jsonb(ps) - 'customer_id' from public.pending_customer_settings ps
           where ps.customer_id = c.id order by ps.effective_from desc limit 1) as pending,
         (select count(*) from public.customer_brands cb where cb.customer_id = c.id) as brands_used,
         b.id as cycle_id, b.cycle_start, b.cycle_end, b.api_calls as cycle_calls, b.api_oob_calls as cycle_oob_calls,
         b.vin_calls as cycle_vin_calls, b.blocked_calls as cycle_blocked
  from public.customers c
  left join public.current_customer_settings s on s.customer_id = c.id
  left join public.plans p on p.id = s.plan_id
  left join lateral (select * from public.billing_cycles bc where bc.customer_id = c.id and bc.status = 'open'
                     order by bc.cycle_start desc limit 1) b on true;

-- Replace a customer's allowed brands in one go (the brand-limit trigger still applies per row).
create or replace function public.set_customer_brands(p_customer uuid, p_brands text[]) returns integer
language plpgsql set search_path = '' as $$
declare n int;
begin
  delete from public.customer_brands where customer_id = p_customer and not (brand = any(p_brands));
  insert into public.customer_brands (customer_id, brand)
    select p_customer, b from unnest(p_brands) b
    where not exists (select 1 from public.customer_brands x where x.customer_id = p_customer and x.brand = b);
  select count(*) into n from public.customer_brands where customer_id = p_customer;
  return n;
end $$;

revoke all on function public.dash_series(date, date, uuid[], text), public.dash_breakdown(date, date, uuid[], text),
  public.set_customer_brands(uuid, text[]) from public, anon, authenticated;
revoke all on public.v_customer_overview from anon, authenticated;

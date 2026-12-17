-- Packages: a monthly fee buys an allowance of API calls and a number of brands.
-- Per-call price = fee / calls (Bitsy-Auto: R1 666,67 / 100 000 = R0,017).
-- Calls above the allowance: per-call price + R0,003 (R0,017 -> R0,020).
-- Each extra block of 50 brands: +5% on the per-call price, so +5% on the fee and the out-of-bundle base (R0,017 -> R0,0178).
-- VIN searches: R0,88 each, none included; vin allowance NULL = no cap.

-- Views are rebuilt so they include the new columns and allow the rate columns to take 5 decimals.
drop view public.billing_export;
drop view public.current_customer_settings;

alter table public.plans alter column api_rate type numeric(12,5), alter column vin_rate type numeric(12,5),
  alter column api_oob_rate type numeric(12,5), alter column vin_oob_rate type numeric(12,5);
alter table public.customer_settings alter column api_rate type numeric(12,5), alter column vin_rate type numeric(12,5),
  alter column api_oob_rate type numeric(12,5), alter column vin_oob_rate type numeric(12,5);
alter table public.billing_cycles alter column api_rate type numeric(12,5), alter column vin_rate type numeric(12,5),
  alter column api_oob_rate type numeric(12,5), alter column vin_oob_rate type numeric(12,5);

alter table public.plans add column monthly_fee numeric(12,2) not null default 0 check (monthly_fee >= 0),
                         add column sort_order smallint not null default 0,
                         add column oob_surcharge numeric(12,4) not null default 0.003,
                         add column brand_block_size integer not null default 50,
                         add column brand_block_markup numeric(6,4) not null default 0.05;
alter table public.plans alter column vin_calls drop not null, alter column vin_calls set default null;
alter table public.customer_settings alter column vin_calls drop not null, alter column vin_calls set default null;
alter table public.billing_cycles alter column vin_allowance drop not null;
comment on column public.plans.vin_calls is 'VIN search cap per cycle. NULL = no cap (every search charged at vin_rate).';
alter table public.customer_settings add column plan_id text references public.plans,
                                     add column monthly_fee numeric(12,2) not null default 0 check (monthly_fee >= 0),
                                     add column max_brands integer check (max_brands is null or max_brands >= 0),
                                     add column extra_brand_blocks integer not null default 0 check (extra_brand_blocks >= 0);
alter table public.billing_cycles add column plan_id text,
                                  add column monthly_fee numeric(12,2) not null default 0,
                                  add column max_brands integer,
                                  add column fee_amount numeric(14,2);
create view public.current_customer_settings with (security_invoker = true) as
  select distinct on (customer_id) * from public.customer_settings
  where effective_from <= now() order by customer_id, effective_from desc;
revoke all on public.current_customer_settings from anon, authenticated;
comment on column public.customer_settings.max_brands is 'How many fitment brands the customer may tick. NULL = no limit.';

insert into public.plans (id, name, api_calls, vin_calls, monthly_fee, max_brands, api_rate, vin_rate, vin_oob_rate, api_oob_rate, sort_order) values
  ('bitsy_lite', 'Bitsy-Lite',    50000, null,   833.33, 25, 0, 0.88, 0.88, 0, 1),
  ('bitsy_auto', 'Bitsy-Auto',   100000, null,  1666.67, 50, 0, 0.88, 0.88, 0, 2),
  ('tier_2',     'Tier 2',       250000, null,  4166.67, 50, 0, 0.88, 0.88, 0, 3),
  ('tier_3',     'Tier 3',       500000, null,  8333.33, 50, 0, 0.88, 0.88, 0, 4),
  ('tier_4',     'Tier 4',       750000, null, 15000.00, 50, 0, 0.88, 0.88, 0, 5);
update public.plans set api_oob_rate = round(monthly_fee / api_calls, 3) + oob_surcharge;

-- Price of a package with extra brand blocks. The dashboard uses this to fill in a customer's settings.
create or replace function public.package_price(p_plan text, p_extra_blocks int default 0)
returns table (plan_id text, monthly_fee numeric, max_brands int, api_calls int, vin_calls int,
               per_call numeric, api_oob_rate numeric, vin_rate numeric)
language sql stable set search_path = '' as $$
  select p.id,
         round(p.monthly_fee * (1 + p.brand_block_markup * p_extra_blocks), 2),
         p.max_brands + p.brand_block_size * p_extra_blocks,
         p.api_calls, p.vin_calls,
         round(round(p.monthly_fee / p.api_calls, 3) * (1 + p.brand_block_markup * p_extra_blocks), 5),
         round(round(p.monthly_fee / p.api_calls, 3) * (1 + p.brand_block_markup * p_extra_blocks) + p.oob_surcharge, 5),
         p.vin_rate
  from public.plans p where p.id = p_plan;
$$;
alter table public.customers alter column plan_id set default 'bitsy_auto';

-- Brand limit: refuse ticking more brands than the package allows.
create or replace function public.enforce_brand_limit() returns trigger
language plpgsql set search_path = '' as $$
declare v_max int; v_n int;
begin
  select max_brands into v_max from public.current_customer_settings where customer_id = new.customer_id;
  if v_max is null then return new; end if;
  select count(*) into v_n from public.customer_brands where customer_id = new.customer_id;
  if v_n >= v_max then
    raise exception 'Brand limit reached: this package allows % brands', v_max using errcode = 'check_violation';
  end if;
  return new;
end $$;
create trigger customer_brands_limit before insert on public.customer_brands
  for each row execute function public.enforce_brand_limit();

create or replace function public.open_cycle(p_customer uuid) returns bigint
language plpgsql set search_path = '' as $$
declare c record; b record; s record; v_id bigint;
begin
  select * into c from public.customers where id = p_customer;
  if not found then return null; end if;
  select * into b from public.cycle_bounds(c.cycle_anchor_day, public.sast_today());
  select id into v_id from public.billing_cycles where customer_id = p_customer and cycle_start = b.cycle_start;
  if v_id is not null then return v_id; end if;

  select plan_id, monthly_fee, max_brands, api_calls, vin_calls, api_rate, vin_rate, api_oob_rate, vin_oob_rate, api_over_limit, vin_over_limit
    into s from public.current_customer_settings where customer_id = p_customer;
  if not found then
    select p.id plan_id, coalesce(p.monthly_fee,0) monthly_fee, p.max_brands, coalesce(p.api_calls,0) api_calls, p.vin_calls,
           coalesce(p.api_rate,0) api_rate, coalesce(p.vin_rate,0) vin_rate, coalesce(p.api_oob_rate,0) api_oob_rate,
           coalesce(p.vin_oob_rate,0) vin_oob_rate, 'block'::text api_over_limit, 'block'::text vin_over_limit
      into s from (select 1) x left join public.plans p on p.id = c.plan_id;
  end if;

  insert into public.billing_cycles (customer_id, cycle_start, cycle_end, plan_id, monthly_fee, max_brands, api_allowance, vin_allowance,
                                     api_rate, vin_rate, api_oob_rate, vin_oob_rate, api_over_limit, vin_over_limit)
  values (p_customer, b.cycle_start, b.cycle_end, s.plan_id, s.monthly_fee, s.max_brands, s.api_calls, s.vin_calls,
          s.api_rate, s.vin_rate, s.api_oob_rate, s.vin_oob_rate, s.api_over_limit, s.vin_over_limit)
  on conflict (customer_id, cycle_start) do nothing
  returning id into v_id;
  if v_id is null then
    select id into v_id from public.billing_cycles where customer_id = p_customer and cycle_start = b.cycle_start;
  end if;
  return v_id;
end $$;

create or replace function public.apply_settings_to_open_cycle() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.effective_from <= now() then
    update public.billing_cycles set
      plan_id = new.plan_id, monthly_fee = new.monthly_fee, max_brands = new.max_brands,
      api_allowance = new.api_calls, vin_allowance = new.vin_calls,
      api_rate = new.api_rate, vin_rate = new.vin_rate,
      api_oob_rate = new.api_oob_rate, vin_oob_rate = new.vin_oob_rate,
      api_over_limit = new.api_over_limit, vin_over_limit = new.vin_over_limit
    where customer_id = new.customer_id and status = 'open';
  end if;
  return new;
end $$;

create or replace function public.close_cycles() returns integer
language plpgsql set search_path = '' as $$
declare n integer; c record;
begin
  with x as (
    select id, monthly_fee f,
      round((api_calls - api_oob_calls) * api_rate, 2) a,
      round((vin_calls - vin_oob_calls) * vin_rate, 2) v,
      case when api_over_limit = 'bill' then round(api_oob_calls * api_oob_rate, 2) else 0 end ao,
      case when vin_over_limit = 'bill' then round(vin_oob_calls * vin_oob_rate, 2) else 0 end vo
    from public.billing_cycles where status = 'open' and cycle_end < public.sast_today()
  )
  update public.billing_cycles b set status = 'closed', closed_at = now(), fee_amount = x.f,
    api_amount = x.a, vin_amount = x.v, api_oob_amount = x.ao, vin_oob_amount = x.vo,
    total_amount = x.f + x.a + x.v + x.ao + x.vo
  from x where b.id = x.id;
  get diagnostics n = row_count;
  for c in select id from public.customers where status in ('active','trial') loop
    perform public.open_cycle(c.id);
  end loop;
  return n;
end $$;

create view public.billing_export with (security_invoker = true) as
  select b.id as cycle_id, b.customer_id, c.name as customer_name, b.cycle_start, b.cycle_end, b.currency,
         b.api_allowance, b.api_calls, b.api_oob_calls, b.api_rate, b.api_oob_rate, b.api_over_limit,
         b.vin_allowance, b.vin_calls, b.vin_oob_calls, b.vin_rate, b.vin_oob_rate, b.vin_over_limit,
         b.blocked_calls, b.api_amount, b.vin_amount, b.api_oob_amount, b.vin_oob_amount, b.total_amount, b.closed_at,
         b.plan_id, p.name as plan_name, b.monthly_fee, b.fee_amount
  from public.billing_cycles b join public.customers c on c.id = b.customer_id left join public.plans p on p.id = b.plan_id
  where b.status = 'closed' and not c.test_mode;
revoke all on public.billing_export from anon, authenticated;
revoke all on function public.enforce_brand_limit(), public.package_price(text, int) from public, anon, authenticated;

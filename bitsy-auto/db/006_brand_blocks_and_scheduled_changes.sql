-- 1. Tier 4 uses the same per-call price as the others: 750 000 x R0,0167 -> R12 500,00.
-- 2. Extra brands come in blocks of 10; each block adds 5% to the per-call price, compounding
--    (n blocks -> x 1,05^n), and the monthly fee scales the same way. Any extra brand needs a whole block.
-- 3. Package changes start on the customer's next billing cycle. Until then, calls above the current
--    allowance are charged at the current out-of-bundle rate.

update public.plans set per_call = 0.0167, monthly_fee = 12500.00 where id = 'tier_4';
update public.plans set brand_block_size = 10;
update public.plans set api_oob_rate = per_call + oob_surcharge;
comment on column public.plans.brand_block_markup is 'Compounding markup per extra brand block: price x (1 + markup)^blocks.';

create or replace function public.package_price(p_plan text, p_extra_blocks int default 0)
returns table (plan_id text, monthly_fee numeric, max_brands int, api_calls int, vin_calls int,
               per_call numeric, api_oob_rate numeric, vin_rate numeric)
language sql stable set search_path = '' as $$
  select p.id,
         round(p.monthly_fee * power(1 + p.brand_block_markup, p_extra_blocks), 2),
         p.max_brands + p.brand_block_size * p_extra_blocks,
         p.api_calls, p.vin_calls,
         round(p.per_call * power(1 + p.brand_block_markup, p_extra_blocks), 5),
         round(p.per_call * power(1 + p.brand_block_markup, p_extra_blocks) + p.oob_surcharge, 5),
         p.vin_rate
  from public.plans p where p.id = p_plan;
$$;

-- Blocks needed for a number of brands on a package (any brand above the package's allowance needs a whole block).
create or replace function public.brand_blocks_needed(p_plan text, p_brands int) returns int
language sql stable set search_path = '' as $$
  select greatest(0, ceil((p_brands - p.max_brands)::numeric / p.brand_block_size))::int
  from public.plans p where p.id = p_plan;
$$;

-- First day of the customer's next billing cycle.
create or replace function public.next_cycle_start(p_customer uuid) returns date
language sql stable set search_path = '' as $$
  select (b.cycle_end + 1)
  from public.customers c, public.cycle_bounds(c.cycle_anchor_day, public.sast_today()) b
  where c.id = p_customer;
$$;

-- Set a customer's package. By default it starts on the next billing cycle (00:00 SAST on its first day);
-- p_immediate = true is for a brand-new customer's first package. A newer schedule replaces an older pending one.
-- Other settings (VIN price and cap, over-limit behaviour, alert level) are carried over from the current row.
create or replace function public.set_package(p_customer uuid, p_plan text, p_extra_blocks int default 0,
                                              p_changed_by uuid default null, p_immediate boolean default false)
returns public.customer_settings
language plpgsql set search_path = '' as $$
declare pp record; cur record; v_from timestamptz; r public.customer_settings;
begin
  select * into pp from public.package_price(p_plan, p_extra_blocks);
  if not found then raise exception 'Unknown package %', p_plan; end if;
  select * into cur from public.current_customer_settings where customer_id = p_customer;
  v_from := case when p_immediate or cur.customer_id is null then now()
                 else (public.next_cycle_start(p_customer)::timestamp at time zone 'Africa/Johannesburg') end;

  delete from public.customer_settings where customer_id = p_customer and effective_from > now();

  insert into public.customer_settings (customer_id, effective_from, plan_id, extra_brand_blocks, monthly_fee, max_brands,
                                        api_calls, vin_calls, api_rate, vin_rate, api_oob_rate, vin_oob_rate,
                                        api_over_limit, vin_over_limit, alert_pct, changed_by, note)
  values (p_customer, v_from, pp.plan_id, p_extra_blocks, pp.monthly_fee, pp.max_brands,
          pp.api_calls, cur.vin_calls, 0, coalesce(cur.vin_rate, pp.vin_rate), pp.api_oob_rate, coalesce(cur.vin_oob_rate, pp.vin_rate),
          coalesce(cur.api_over_limit, 'bill'), coalesce(cur.vin_over_limit, 'bill'), coalesce(cur.alert_pct, 80),
          p_changed_by, case when v_from > now() then 'Scheduled package change' else 'Package set' end)
  returning * into r;

  if v_from <= now() then
    update public.customers set plan_id = p_plan where id = p_customer;
  end if;
  return r;
end $$;

-- Pending (future-dated) settings, for the dashboard's "scheduled change" note.
create view public.pending_customer_settings with (security_invoker = true) as
  select * from public.customer_settings where effective_from > now();

-- The package recorded on customers.plan_id follows the settings once a scheduled change starts.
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
           coalesce(p.vin_oob_rate,0) vin_oob_rate, 'bill'::text api_over_limit, 'bill'::text vin_over_limit
      into s from (select 1) x left join public.plans p on p.id = c.plan_id;
  elsif s.plan_id is distinct from c.plan_id and s.plan_id is not null then
    update public.customers set plan_id = s.plan_id where id = p_customer;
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

revoke all on function public.package_price(text, int), public.brand_blocks_needed(text, int), public.next_cycle_start(uuid),
  public.set_package(uuid, text, int, uuid, boolean) from public, anon, authenticated;
revoke all on public.pending_customer_settings from anon, authenticated;

-- Store the base price per API call explicitly (R0,0167), instead of deriving it from fee / calls.
-- Out of bundle = per_call x (1 + 5% per extra brand block) + R0,003.
alter table public.plans add column per_call numeric(12,5);
update public.plans set per_call = round(monthly_fee / api_calls, 4);
alter table public.plans alter column per_call set not null;
update public.plans set api_oob_rate = per_call + oob_surcharge;

create or replace function public.package_price(p_plan text, p_extra_blocks int default 0)
returns table (plan_id text, monthly_fee numeric, max_brands int, api_calls int, vin_calls int,
               per_call numeric, api_oob_rate numeric, vin_rate numeric)
language sql stable set search_path = '' as $$
  select p.id,
         round(p.monthly_fee * (1 + p.brand_block_markup * p_extra_blocks), 2),
         p.max_brands + p.brand_block_size * p_extra_blocks,
         p.api_calls, p.vin_calls,
         round(p.per_call * (1 + p.brand_block_markup * p_extra_blocks), 5),
         round(p.per_call * (1 + p.brand_block_markup * p_extra_blocks) + p.oob_surcharge, 5),
         p.vin_rate
  from public.plans p where p.id = p_plan;
$$;
revoke all on function public.package_price(text, int) from public, anon, authenticated;

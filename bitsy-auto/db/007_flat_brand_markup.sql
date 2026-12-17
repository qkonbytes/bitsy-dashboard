-- Extra brand blocks (10 brands each) add a flat 5% each: price x (1 + 0,05 x blocks). No compounding.
comment on column public.plans.brand_block_markup is 'Flat markup per extra brand block: price x (1 + markup x blocks).';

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

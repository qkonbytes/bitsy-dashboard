-- Rules taken from the working CentParts setup:
--  * Only successful lookups are charged: any non-2xx result from the TecDoc side is refunded (not just 5xx).
--  * Brands are enforced by passing the customer's allowed TecDoc brands into the articles request,
--    so the gateway needs the customer's config (status, test mode, brand list) in one call it can cache.

create or replace function public.complete_call(p_event_id bigint, p_occurred_at timestamptz, p_status int,
                                                p_latency_ms int default null, p_error text default null)
returns void language plpgsql set search_path = '' as $$
declare e record;
begin
  select outcome, kind, cycle_id into e from public.usage_events
   where occurred_at = p_occurred_at and id = p_event_id and status_code is null for update;
  if not found then return; end if;
  if (p_status < 200 or p_status >= 300) and e.outcome in ('in_bundle','out_of_bundle') then
    update public.billing_cycles set
      api_calls     = api_calls     - (e.kind = 'api')::int,
      vin_calls     = vin_calls     - (e.kind = 'vin')::int,
      api_oob_calls = api_oob_calls - (e.kind = 'api' and e.outcome = 'out_of_bundle')::int,
      vin_oob_calls = vin_oob_calls - (e.kind = 'vin' and e.outcome = 'out_of_bundle')::int
    where id = e.cycle_id and status = 'open';
  end if;
  update public.usage_events set
    status_code = p_status, latency_ms = p_latency_ms, error_message = left(p_error, 500),
    outcome = case when (p_status < 200 or p_status >= 300) and outcome in ('in_bundle','out_of_bundle') then 'error' else outcome end
  where occurred_at = p_occurred_at and id = p_event_id;
end $$;

-- What the gateway needs to serve a key: customer, status, test mode and the TecDoc brand names it may query.
-- Returns NULL for an unknown or revoked key. The gateway may cache this for a short time (e.g. 60 s).
create or replace function public.gateway_config(p_key_hash text) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'customer_id', c.id, 'status', c.status, 'test_mode', c.test_mode,
    'brands', coalesce((select jsonb_agg(coalesce(b.tecdoc_brand, b.name) order by b.name)
                        from public.customer_brands cb join public.brands b on b.name = cb.brand
                        where cb.customer_id = c.id and b.active), '[]'::jsonb))
  from public.api_keys k join public.customers c on c.id = k.customer_id
  where k.key_hash = p_key_hash and k.revoked_at is null;
$$;
revoke all on function public.gateway_config(text) from public, anon, authenticated;

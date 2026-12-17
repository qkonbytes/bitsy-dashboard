-- Store the brand under its official name, whatever case the client sends.
create or replace function public.record_call(p_key_hash text, p_endpoint text, p_kind text,
                                              p_brand text default null, p_request_id text default null)
returns jsonb language plpgsql set search_path = '' as $$
declare k record; v_status text; v_cycle bigint; cy record; v_used int; v_allow int; v_mode text;
        v_out text; v_ev bigint; v_brand text; v_at timestamptz := now();
begin
  if p_kind not in ('api','vin') then raise exception 'kind must be api or vin'; end if;

  select id, customer_id into k from public.api_keys where key_hash = p_key_hash and revoked_at is null;
  if not found then return jsonb_build_object('allowed', false, 'reason', 'invalid_key'); end if;

  select status into v_status from public.customers where id = k.customer_id;
  if v_status not in ('active','trial') then
    return jsonb_build_object('allowed', false, 'reason', 'customer_' || v_status, 'customer_id', k.customer_id);
  end if;

  update public.api_keys set last_used_at = v_at
   where id = k.id and (last_used_at is null or last_used_at < v_at - interval '1 minute');

  v_cycle := public.open_cycle(k.customer_id);

  if p_brand is not null then
    select brand into v_brand from public.customer_brands where customer_id = k.customer_id and lower(brand) = lower(p_brand);
  end if;
  if p_brand is not null and v_brand is null then
    update public.billing_cycles set denied_brand_calls = denied_brand_calls + 1 where id = v_cycle;
    insert into public.usage_events (occurred_at, customer_id, cycle_id, key_id, request_id, endpoint, kind, brand, outcome, status_code)
    values (v_at, k.customer_id, v_cycle, k.id, p_request_id, p_endpoint, p_kind, p_brand, 'denied_brand', 403);
    return jsonb_build_object('allowed', false, 'reason', 'brand_not_allowed', 'customer_id', k.customer_id);
  end if;

  select * into cy from public.billing_cycles where id = v_cycle for update;
  if p_kind = 'vin' then v_used := cy.vin_calls; v_allow := cy.vin_allowance; v_mode := cy.vin_over_limit;
  else v_used := cy.api_calls; v_allow := cy.api_allowance; v_mode := cy.api_over_limit; end if;

  if v_used >= v_allow then
    if v_mode = 'block' then
      update public.billing_cycles set blocked_calls = blocked_calls + 1 where id = v_cycle;
      insert into public.usage_events (occurred_at, customer_id, cycle_id, key_id, request_id, endpoint, kind, brand, outcome, status_code)
      values (v_at, k.customer_id, v_cycle, k.id, p_request_id, p_endpoint, p_kind, v_brand, 'blocked', 429);
      return jsonb_build_object('allowed', false, 'reason', 'allowance_reached', 'customer_id', k.customer_id, 'cycle_id', v_cycle);
    end if;
    v_out := 'out_of_bundle';
  else
    v_out := 'in_bundle';
  end if;

  update public.billing_cycles set
    api_calls     = api_calls     + (p_kind = 'api')::int,
    vin_calls     = vin_calls     + (p_kind = 'vin')::int,
    api_oob_calls = api_oob_calls + (p_kind = 'api' and v_out = 'out_of_bundle')::int,
    vin_oob_calls = vin_oob_calls + (p_kind = 'vin' and v_out = 'out_of_bundle')::int
  where id = v_cycle;

  insert into public.usage_events (occurred_at, customer_id, cycle_id, key_id, request_id, endpoint, kind, brand, outcome)
  values (v_at, k.customer_id, v_cycle, k.id, p_request_id, p_endpoint, p_kind, v_brand, v_out)
  returning id into v_ev;

  return jsonb_build_object('allowed', true, 'customer_id', k.customer_id, 'cycle_id', v_cycle, 'outcome', v_out,
                            'remaining', greatest(v_allow - v_used - 1, 0), 'event_id', v_ev, 'occurred_at', v_at);
end $$;

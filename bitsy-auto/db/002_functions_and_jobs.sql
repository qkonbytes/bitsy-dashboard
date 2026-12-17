-- Bitsy Auto control plane: cycle maths, gateway functions, rollups, retention, cycle close, cron.

-- Cycle that contains p_on for a customer whose cycle starts on p_anchor (1-31).
create or replace function public.cycle_bounds(p_anchor int, p_on date, out cycle_start date, out cycle_end date)
language plpgsql immutable set search_path = '' as $$
declare m date := date_trunc('month', p_on)::date; c date;
begin
  c := m + (least(p_anchor, extract(day from (m + interval '1 month - 1 day'))::int) - 1);
  if c > p_on then
    m := (m - interval '1 month')::date;
    c := m + (least(p_anchor, extract(day from (m + interval '1 month - 1 day'))::int) - 1);
  end if;
  cycle_start := c;
  m := (date_trunc('month', c) + interval '1 month')::date;
  cycle_end := (m + (least(p_anchor, extract(day from (m + interval '1 month - 1 day'))::int) - 1)) - 1;
end $$;

-- Returns the open cycle id for today, creating it from the customer's current settings if needed.
create or replace function public.open_cycle(p_customer uuid) returns bigint
language plpgsql set search_path = '' as $$
declare c record; b record; s record; v_id bigint;
begin
  select * into c from public.customers where id = p_customer;
  if not found then return null; end if;
  select * into b from public.cycle_bounds(c.cycle_anchor_day, public.sast_today());
  select id into v_id from public.billing_cycles where customer_id = p_customer and cycle_start = b.cycle_start;
  if v_id is not null then return v_id; end if;

  select api_calls, vin_calls, api_rate, vin_rate, api_oob_rate, vin_oob_rate, api_over_limit, vin_over_limit
    into s from public.current_customer_settings where customer_id = p_customer;
  if not found then
    select coalesce(p.api_calls,0) api_calls, coalesce(p.vin_calls,0) vin_calls, coalesce(p.api_rate,0) api_rate,
           coalesce(p.vin_rate,0) vin_rate, coalesce(p.api_oob_rate,0) api_oob_rate, coalesce(p.vin_oob_rate,0) vin_oob_rate,
           'block'::text api_over_limit, 'block'::text vin_over_limit
      into s from (select 1) x left join public.plans p on p.id = c.plan_id;
  end if;

  insert into public.billing_cycles (customer_id, cycle_start, cycle_end, api_allowance, vin_allowance, api_rate, vin_rate,
                                     api_oob_rate, vin_oob_rate, api_over_limit, vin_over_limit)
  values (p_customer, b.cycle_start, b.cycle_end, s.api_calls, s.vin_calls, s.api_rate, s.vin_rate,
          s.api_oob_rate, s.vin_oob_rate, s.api_over_limit, s.vin_over_limit)
  on conflict (customer_id, cycle_start) do nothing
  returning id into v_id;
  if v_id is null then
    select id into v_id from public.billing_cycles where customer_id = p_customer and cycle_start = b.cycle_start;
  end if;
  return v_id;
end $$;

-- New settings take effect on the open cycle straight away; closed cycles keep the values they were billed on.
create or replace function public.apply_settings_to_open_cycle() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.effective_from <= now() then
    update public.billing_cycles set
      api_allowance = new.api_calls, vin_allowance = new.vin_calls,
      api_rate = new.api_rate, vin_rate = new.vin_rate,
      api_oob_rate = new.api_oob_rate, vin_oob_rate = new.vin_oob_rate,
      api_over_limit = new.api_over_limit, vin_over_limit = new.vin_over_limit
    where customer_id = new.customer_id and status = 'open';
  end if;
  return new;
end $$;
create trigger customer_settings_apply after insert on public.customer_settings
  for each row execute function public.apply_settings_to_open_cycle();

-- Gateway step 1, before calling TecDoc: check key, customer, brand and allowance, count the call, log it.
-- Returns {allowed, reason?, customer_id, cycle_id, outcome, remaining, event_id, occurred_at}.
create or replace function public.record_call(p_key_hash text, p_endpoint text, p_kind text,
                                              p_brand text default null, p_request_id text default null)
returns jsonb language plpgsql set search_path = '' as $$
declare k record; v_status text; v_cycle bigint; cy record; v_used int; v_allow int; v_mode text;
        v_out text; v_ev bigint; v_at timestamptz := now();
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

  if p_brand is not null and not exists (
       select 1 from public.customer_brands where customer_id = k.customer_id and lower(brand) = lower(p_brand)) then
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
      values (v_at, k.customer_id, v_cycle, k.id, p_request_id, p_endpoint, p_kind, p_brand, 'blocked', 429);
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
  values (v_at, k.customer_id, v_cycle, k.id, p_request_id, p_endpoint, p_kind, p_brand, v_out)
  returning id into v_ev;

  return jsonb_build_object('allowed', true, 'customer_id', k.customer_id, 'cycle_id', v_cycle, 'outcome', v_out,
                            'remaining', greatest(v_allow - v_used - 1, 0), 'event_id', v_ev, 'occurred_at', v_at);
end $$;

-- Gateway step 2, after TecDoc answers: store status and timing. A 5xx is our failure, so the call is not charged.
create or replace function public.complete_call(p_event_id bigint, p_occurred_at timestamptz, p_status int,
                                                p_latency_ms int default null, p_error text default null)
returns void language plpgsql set search_path = '' as $$
declare e record;
begin
  select outcome, kind, cycle_id into e from public.usage_events
   where occurred_at = p_occurred_at and id = p_event_id and status_code is null for update;
  if not found then return; end if;
  if p_status >= 500 and e.outcome in ('in_bundle','out_of_bundle') then
    update public.billing_cycles set
      api_calls     = api_calls     - (e.kind = 'api')::int,
      vin_calls     = vin_calls     - (e.kind = 'vin')::int,
      api_oob_calls = api_oob_calls - (e.kind = 'api' and e.outcome = 'out_of_bundle')::int,
      vin_oob_calls = vin_oob_calls - (e.kind = 'vin' and e.outcome = 'out_of_bundle')::int
    where id = e.cycle_id and status = 'open';
  end if;
  update public.usage_events set
    status_code = p_status, latency_ms = p_latency_ms, error_message = left(p_error, 500),
    outcome = case when p_status >= 500 and outcome in ('in_bundle','out_of_bundle') then 'error' else outcome end
  where occurred_at = p_occurred_at and id = p_event_id;
end $$;

-- Summarise one SAST day into usage_daily (safe to run repeatedly).
create or replace function public.rollup_day(p_day date) returns void
language plpgsql set search_path = '' as $$
declare lo timestamptz := (p_day::timestamp at time zone 'Africa/Johannesburg');
        hi timestamptz := ((p_day + 1)::timestamp at time zone 'Africa/Johannesburg');
begin
  if p_day < public.sast_today() - 30 then
    raise notice 'Raw calls for % may already be removed; summary left as is.', p_day; return;
  end if;
  delete from public.usage_daily where day = p_day;
  insert into public.usage_daily (day, customer_id, endpoint, kind, brand, calls, in_bundle, out_of_bundle, blocked, denied_brand, errors)
  select p_day, e.customer_id, e.endpoint, e.kind, coalesce(e.brand, ''),
         count(*) filter (where e.outcome in ('in_bundle','out_of_bundle')),
         count(*) filter (where e.outcome = 'in_bundle'),
         count(*) filter (where e.outcome = 'out_of_bundle'),
         count(*) filter (where e.outcome = 'blocked'),
         count(*) filter (where e.outcome = 'denied_brand'),
         count(*) filter (where e.outcome = 'error' or e.status_code >= 400)
  from public.usage_events e
  join public.customers c on c.id = e.customer_id
  where e.occurred_at >= lo and e.occurred_at < hi
  group by e.customer_id, e.endpoint, e.kind, coalesce(e.brand, '');
  insert into public.rollup_log (day, rolled_at, final) values (p_day, now(), p_day < public.sast_today())
  on conflict (day) do update set rolled_at = excluded.rolled_at, final = excluded.final;
end $$;

-- Create partitions a week ahead; drop raw days older than 32 days once both SAST days they cover are summarised.
create or replace function public.maintain_usage_partitions() returns void
language plpgsql set search_path = '' as $$
declare d date; r record; lo date; n text;
begin
  for d in select generate_series((now() at time zone 'UTC')::date - 1, (now() at time zone 'UTC')::date + 7, interval '1 day')::date loop
    n := 'usage_events_p' || to_char(d, 'YYYYMMDD');
    if to_regclass('public.' || n) is null then
      begin
        execute format('create table public.%I partition of public.usage_events for values from (%L) to (%L)',
                       n, (d::timestamp at time zone 'UTC'), ((d + 1)::timestamp at time zone 'UTC'));
        execute format('alter table public.%I enable row level security', n);
      exception when others then
        raise warning 'Could not create partition %: %', n, sqlerrm;
      end;
    end if;
  end loop;

  for r in select c.relname from pg_catalog.pg_inherits i
           join pg_catalog.pg_class c on c.oid = i.inhrelid
           join pg_catalog.pg_class p on p.oid = i.inhparent
           join pg_catalog.pg_namespace ns on ns.oid = p.relnamespace
           where ns.nspname = 'public' and p.relname = 'usage_events' and c.relname ~ '^usage_events_p[0-9]{8}$' loop
    lo := to_date(substr(r.relname, 15), 'YYYYMMDD');
    if lo < (now() at time zone 'UTC')::date - 32
       and exists (select 1 from public.rollup_log where day = lo and final)
       and exists (select 1 from public.rollup_log where day = lo + 1 and final) then
      execute format('drop table public.%I', r.relname);
    end if;
  end loop;
end $$;

-- Lock totals for cycles that ended before today, then open the next cycle for live customers.
create or replace function public.close_cycles() returns integer
language plpgsql set search_path = '' as $$
declare n integer; c record;
begin
  with x as (
    select id,
      round((api_calls - api_oob_calls) * api_rate, 2) a,
      round((vin_calls - vin_oob_calls) * vin_rate, 2) v,
      case when api_over_limit = 'bill' then round(api_oob_calls * api_oob_rate, 2) else 0 end ao,
      case when vin_over_limit = 'bill' then round(vin_oob_calls * vin_oob_rate, 2) else 0 end vo
    from public.billing_cycles where status = 'open' and cycle_end < public.sast_today()
  )
  update public.billing_cycles b set status = 'closed', closed_at = now(),
    api_amount = x.a, vin_amount = x.v, api_oob_amount = x.ao, vin_oob_amount = x.vo, total_amount = x.a + x.v + x.ao + x.vo
  from x where b.id = x.id;
  get diagnostics n = row_count;
  for c in select id from public.customers where status in ('active','trial') loop
    perform public.open_cycle(c.id);
  end loop;
  return n;
end $$;

-- Bitsy Billing: read billing_export, create the Zoho invoice, then call this with the Zoho invoice number.
create or replace function public.mark_cycle_exported(p_cycle_id bigint, p_billing_ref text) returns void
language sql set search_path = '' as $$
  update public.billing_cycles set status = 'exported', exported_at = now(), billing_ref = p_billing_ref
  where id = p_cycle_id and status = 'closed';
$$;

create view public.billing_export with (security_invoker = true) as
  select b.id as cycle_id, b.customer_id, c.name as customer_name, b.cycle_start, b.cycle_end, b.currency,
         b.api_allowance, b.api_calls, b.api_oob_calls, b.api_rate, b.api_oob_rate, b.api_over_limit,
         b.vin_allowance, b.vin_calls, b.vin_oob_calls, b.vin_rate, b.vin_oob_rate, b.vin_over_limit,
         b.blocked_calls, b.api_amount, b.vin_amount, b.api_oob_amount, b.vin_oob_amount, b.total_amount, b.closed_at
  from public.billing_cycles b join public.customers c on c.id = b.customer_id
  where b.status = 'closed' and not c.test_mode;

-- Only the secret/service key may call these.
revoke all on function public.cycle_bounds(int, date), public.open_cycle(uuid), public.record_call(text, text, text, text, text),
  public.complete_call(bigint, timestamptz, int, int, text), public.rollup_day(date), public.maintain_usage_partitions(),
  public.close_cycles(), public.mark_cycle_exported(bigint, text), public.sast_today()
  from public, anon, authenticated;
revoke all on public.billing_export from anon, authenticated;

-- First partitions now, then scheduled jobs.
select public.maintain_usage_partitions();
select cron.schedule('auto-partitions', '7 * * * *', 'select public.maintain_usage_partitions()');
select cron.schedule('auto-rollup', '*/15 * * * *', 'select public.rollup_day(public.sast_today()); select public.rollup_day(public.sast_today() - 1);');
select cron.schedule('auto-close-cycles', '10 22 * * *', 'select public.close_cycles()');  -- 00:10 SAST

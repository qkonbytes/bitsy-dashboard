-- Creates an API key for a customer and returns it once. Only its SHA-256 hash is stored.
create or replace function public.create_api_key(p_customer uuid, p_label text default null) returns text
language plpgsql set search_path = '' as $$
declare v_test boolean; v_key text;
begin
  select test_mode into v_test from public.customers where id = p_customer;
  if not found then raise exception 'Unknown customer %', p_customer; end if;
  v_key := (case when v_test then 'bk_test_' else 'bk_live_' end) || encode(extensions.gen_random_bytes(24), 'hex');
  insert into public.api_keys (customer_id, key_prefix, key_hash, label)
  values (p_customer, left(v_key, 12), encode(extensions.digest(v_key, 'sha256'), 'hex'), p_label);
  return v_key;
end $$;
revoke all on function public.create_api_key(uuid, text) from public, anon, authenticated;

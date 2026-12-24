-- 只替换三个函数体：签名、权限与已有的行都不变，新旧客户端都照常工作。
-- 回滚步骤见 supabase/README.md「2026-12-24」一节。

-- 1) 直传写入接管当天的代传行。原来按 left(timestamp, 10) 比较，用不上
--    (user_id, machine_id, timestamp) 索引，每写一行都扫一遍该来源的全部代传行。
--    时间戳是定宽文本（token_logs_timestamp_shape），按当天的首尾取区间与原条件等价，
--    也不必把日期转换成 date 再求次日。
create or replace function public.prefer_direct_usage_v1() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_source text;
  v_day text := pg_catalog.left(new.timestamp, 10);
begin
  if new.user_id is distinct from auth.uid() or new.machine_id !~ '^tl-[0-9a-f]{16}$' then
    return new;
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('shared-usage:' || new.user_id::text, 0));
  select source_id into v_source from public.shared_usage_devices
    where user_id = new.user_id and direct_device = new.machine_id;
  if found then
    delete from public.token_logs
      where user_id = new.user_id and machine_id = 'peer:' || v_source
        and timestamp >= v_day || ' 00:00:00' and timestamp <= v_day || ' 99:99:99';
  end if;
  return new;
end;
$$;

-- 2) 代传多认一个可选字段 cache_write_known，写进 token_logs 的同名列：来源没给缓存写入时，
--    客户端可以说明「不知道」。写入量本身仍须是数字。没带这个字段的请求仍是 null，按原来的规则推断。
--    token_logs 的触发器会清掉不带 x-tokenledger-cache-provenance 请求头的来源标记，
--    所以只带字段、漏带请求头时直接报错，不让标记悄悄丢失。
create or replace function public.sync_shared_usage_v1(
  p_source text, p_device text, p_rows jsonb, p_direct boolean
) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid := auth.uid();
  v_device public.shared_usage_devices%rowtype;
  v_changed integer := 0;
  v_count integer;
begin
  if v_user is null or p_source is null or p_source !~ '^[0-9a-f]{1,64}$'
     or p_device is null or p_device !~ '^tl-[0-9a-f]{16}$'
     or p_direct is null or jsonb_typeof(p_rows) is distinct from 'array'
     or jsonb_array_length(p_rows) > 500 then
    raise exception 'Invalid shared usage input';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('shared-usage:' || v_user::text, 0));
  insert into public.shared_usage_devices (user_id, source_id, relay_device, direct_device)
    values (v_user, p_source, case when not p_direct then p_device end,
            case when p_direct then p_device end)
    on conflict (user_id, source_id) do nothing;
  select * into strict v_device from public.shared_usage_devices
    where user_id = v_user and source_id = p_source;

  if p_direct then
    if v_device.direct_device is not null and v_device.direct_device <> p_device then
      raise exception 'Source already belongs to another direct device';
    end if;
    update public.shared_usage_devices set direct_device = p_device
      where user_id = v_user and source_id = p_source and direct_device is null;
    delete from public.token_logs as proxy
      where proxy.user_id = v_user and proxy.machine_id = 'peer:' || p_source
        and exists (
          select 1 from public.token_logs as direct
          where direct.user_id = v_user and direct.machine_id = p_device
            and pg_catalog.left(direct.timestamp, 10) = pg_catalog.left(proxy.timestamp, 10)
        );
    get diagnostics v_changed = row_count;
    return v_changed;
  end if;

  if v_device.relay_device is null then
    update public.shared_usage_devices set relay_device = p_device
      where user_id = v_user and source_id = p_source;
  elsif v_device.relay_device <> p_device then
    return -1;
  end if;

  if exists (select 1 from jsonb_to_recordset(p_rows) as r(
      tool text, model text, timestamp text, input_tokens bigint, output_tokens bigint,
      cached_tokens bigint, cache_write_tokens bigint, cost_usd double precision, requests bigint)
    where r.tool is null or r.model is null or r.timestamp is null
      or r.timestamp !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2} [0-9]{2}:00:00$'
      or r.input_tokens is null or r.input_tokens < 0 or r.output_tokens is null or r.output_tokens < 0
      or r.cached_tokens is null or r.cached_tokens < 0 or r.cache_write_tokens is null
      or r.cache_write_tokens < 0 or r.cache_write_tokens > r.cached_tokens
      or r.requests is null or r.requests < 1 or r.cost_usd is null
      or r.cost_usd < 0 or r.cost_usd >= 'Infinity'::double precision) then
    raise exception 'Invalid shared usage aggregate';
  end if;

  if coalesce(pg_catalog.current_setting('request.headers', true), '') <> ''
     and (pg_catalog.current_setting('request.headers', true)::jsonb ->> 'x-tokenledger-cache-provenance') is distinct from '1'
     and exists (select 1 from jsonb_to_recordset(p_rows) as r(cache_write_known boolean)
       where r.cache_write_known is not null) then
    raise exception 'Shared usage cache provenance requires its request header';
  end if;

  insert into public.token_logs as stored (
      user_id, tool, model, timestamp, input_tokens, output_tokens, cached_tokens,
      cache_write_tokens, cache_write_known, cost_usd, requests, gateway_requests, machine_id, session_id, unique_key)
    select v_user, r.tool, r.model, r.timestamp, r.input_tokens, r.output_tokens, r.cached_tokens,
      r.cache_write_tokens, r.cache_write_known, r.cost_usd, r.requests, r.requests, 'peer:' || p_source, 'agg',
      'shared_' || pg_catalog.md5(jsonb_build_array(p_source, r.tool, r.model, r.timestamp)::text)
    from jsonb_to_recordset(p_rows) as r(tool text, model text, timestamp text, input_tokens bigint,
      output_tokens bigint, cached_tokens bigint, cache_write_tokens bigint, cache_write_known boolean,
      cost_usd double precision, requests bigint)
    where not exists (select 1 from public.token_logs as direct
      where direct.user_id = v_user and direct.machine_id = v_device.direct_device
        and pg_catalog.left(direct.timestamp, 10) = pg_catalog.left(r.timestamp, 10))
    on conflict (user_id, unique_key) do update set input_tokens = excluded.input_tokens,
      output_tokens = excluded.output_tokens, cached_tokens = excluded.cached_tokens,
      cache_write_tokens = excluded.cache_write_tokens, cache_write_known = excluded.cache_write_known,
      cost_usd = excluded.cost_usd,
      requests = excluded.requests, gateway_requests = excluded.gateway_requests
    where (stored.input_tokens, stored.output_tokens, stored.cached_tokens, stored.cache_write_tokens,
           stored.cache_write_known, stored.cost_usd, stored.requests) is distinct from
          (excluded.input_tokens, excluded.output_tokens, excluded.cached_tokens, excluded.cache_write_tokens,
           excluded.cache_write_known, excluded.cost_usd, excluded.requests);
  get diagnostics v_count = row_count;
  return v_changed + v_count;
end;
$$;

-- 3) v2 看板直接读 token_logs，物化视图的刷新进度与它无关，别的账号上传也会改变那两个值。
--    不再读 sync_state：stale 固定为 false，lastRefreshedAt 为 null（与本机统计一致）。
--    就地替换，保留早先迁移对函数体的修改与已授予的权限。
do $migration$
declare
  signature constant regprocedure := 'private.get_dashboard_stats_v2_base_v5(uuid,jsonb)'::regprocedure;
  definition text := pg_catalog.pg_get_functiondef(signature);
  seam record;
begin
  for seam in
    select * from (values
      (1, $old$  v_dirty_generation bigint;
  v_refreshed_generation bigint;
  v_last_refreshed_at timestamptz;
$old$, ''),
      (2, $old$  select dirty_generation, refreshed_generation, last_refreshed_at
    into v_dirty_generation, v_refreshed_generation, v_last_refreshed_at
  from public.sync_state where id = 1;

$old$, ''),
      (3, $old$'lastRefreshedAt', v_last_refreshed_at,$old$, $new$'lastRefreshedAt', null,$new$),
      (4, $old$'stale', coalesce(v_dirty_generation > v_refreshed_generation, true),$old$, $new$'stale', false,$new$)
    ) as s(step, old_text, new_text) order by step
  loop
    if pg_catalog.strpos(definition, seam.old_text) = 0 then
      raise exception 'dashboard freshness seam % changed', seam.step;
    end if;
    definition := pg_catalog.replace(definition, seam.old_text, seam.new_text);
  end loop;
  execute definition;
end;
$migration$;

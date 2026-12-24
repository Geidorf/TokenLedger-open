\set ON_ERROR_STOP on

begin;
insert into auth.users (id, email) values
  ('10a00000-0000-4000-8000-000000000001', 'shared-a@example.invalid'),
  ('10a00000-0000-4000-8000-000000000002', 'shared-b@example.invalid');

do $$ begin
  if has_function_privilege('anon', 'public.sync_shared_usage_v1(text,text,jsonb,boolean)', 'EXECUTE')
     or has_table_privilege('authenticated', 'public.shared_usage_devices', 'UPDATE') then
    raise exception 'Unexpected shared usage access';
  end if;
end $$;

set local role authenticated;
select set_config('request.jwt.claim.sub', '10a00000-0000-4000-8000-000000000001', true);

do $$
declare
  relay constant text := 'tl-0000000000000001';
  direct constant text := 'tl-0000000000000002';
  other_relay constant text := 'tl-0000000000000003';
  rows constant jsonb := '[{"tool":"claude","model":"example","timestamp":"2026-11-16 23:00:00","input_tokens":3,"output_tokens":1,"cached_tokens":0,"cache_write_tokens":0,"cost_usd":0,"requests":1}, {"tool":"claude","model":"example","timestamp":"2026-11-17 10:00:00","input_tokens":10,"output_tokens":2,"cached_tokens":5,"cache_write_tokens":1,"cost_usd":0,"requests":2}, {"tool":"codex","model":"other-model","timestamp":"2026-11-17 11:00:00","input_tokens":5,"output_tokens":2,"cached_tokens":0,"cache_write_tokens":0,"cost_usd":0,"requests":1}]';
  day18_rows constant jsonb := '[{"tool":"codex","model":"alias-model","timestamp":"2026-11-18 14:00:00","input_tokens":6,"output_tokens":1,"cached_tokens":0,"cache_write_tokens":0,"cost_usd":0,"requests":1}]';
  day19_rows constant jsonb := '[{"tool":"codex","model":"alias-model","timestamp":"2026-11-19 20:00:00","input_tokens":9,"output_tokens":1,"cached_tokens":0,"cache_write_tokens":0,"cost_usd":0,"requests":1}]';
  v_registered integer;
  v_relay_left integer;
  v_provenance jsonb;
  v_summary jsonb;
  v_step record;
begin
  if public.sync_shared_usage_v1('ab', relay, rows, false) <> 3
     then raise exception 'Initial relay failed'; end if;
  if public.sync_shared_usage_v1('ab', relay, rows, false) <> 0
     then raise exception 'Repeat changed identical rows'; end if;
  if public.sync_shared_usage_v1('ab', other_relay, rows, false) <> -1
     then raise exception 'Second relay was accepted'; end if;

  if (select sum(input_tokens + output_tokens) from public.token_logs where machine_id = 'peer:ab') <> 23
     then raise exception 'Unexpected effective token total'; end if;

  perform public.sync_shared_usage_v1('ab', direct, '[]', true);
  insert into public.token_logs (tool, model, input_tokens, output_tokens, timestamp, session_id, unique_key, machine_id)
  values ('claude', 'example', 15, 3, '2026-11-17 10:00:00', 'agg', 'direct-one', direct);

  if public.sync_shared_usage_v1('ab', relay, rows, false) <> 0
     then raise exception 'Late relay overwrote direct day'; end if;
  if (select count(*) from public.token_logs where left(timestamp, 10) = '2026-11-17') <> 1
     or (select count(*) from public.token_logs where machine_id = 'peer:ab') <> 1
     or (select sum(input_tokens + output_tokens) from public.token_logs) <> 22
     then raise exception 'Full-day takeover duplicated usage or removed prior day history'; end if;

  if public.sync_shared_usage_v1('ab', relay, day18_rows, false) <> 1
     then raise exception 'Relay failed for new day'; end if;
  insert into public.token_logs (tool, model, input_tokens, output_tokens, timestamp, session_id, unique_key, machine_id)
  values ('claude', 'example', 8, 2, '2026-11-18 09:00:00', 'agg', 'direct-two', direct);
  if (select count(*) from public.token_logs where machine_id = 'peer:ab') <> 1
     or (select count(*) from public.token_logs where left(timestamp, 10) = '2026-11-18') <> 1
     then raise exception 'Direct write did not remove same-day relay row across hours/models'; end if;

  if public.sync_shared_usage_v1('cd', relay, day19_rows, false) <> 1
     then raise exception 'Relay failed for second source'; end if;
  insert into public.token_logs (tool, model, input_tokens, output_tokens, timestamp, session_id, unique_key, machine_id)
  values ('claude', 'example', 4, 1, '2026-11-19 08:00:00', 'agg', 'direct-cd', other_relay);
  -- 复合断言拆开：条件揉在一起时，失败信息只说明「其中之一不成立」，排查的人还得再猜。
  v_registered := public.sync_shared_usage_v1('cd', other_relay, '[]', true);
  v_relay_left := (select count(*) from public.token_logs where machine_id = 'peer:cd');
  if v_registered <> 1 then
    raise exception 'Direct registration removed % row(s), expected 1', v_registered;
  end if;
  if v_relay_left <> 0 then
    raise exception 'Direct registration left % same-day relay row(s)', v_relay_left;
  end if;

  -- 直传只接管同一天：月末、跨年、当天首尾都不能碰到相邻日期。
  perform public.sync_shared_usage_v1('ef', relay, (
    select jsonb_agg(jsonb_build_object('tool', 'codex', 'model', 'm', 'timestamp', t, 'input_tokens', 1, 'output_tokens', 1,
      'cached_tokens', 0, 'cache_write_tokens', 0, 'cost_usd', 0, 'requests', 1))
    from unnest(array['2026-11-30 23:00:00', '2026-12-01 00:00:00', '2026-12-30 23:00:00', '2026-12-31 00:00:00',
      '2026-12-31 23:00:00', '2027-01-01 00:00:00', '2027-01-01 23:00:00', '2027-01-02 00:00:00']) as t), false);
  perform public.sync_shared_usage_v1('ef', 'tl-0000000000000004', '[]', true);
  insert into public.token_logs (tool, model, input_tokens, output_tokens, timestamp, session_id, unique_key, machine_id) values
    ('claude', 'm', 1, 1, '2026-12-31 12:00:00', 'agg', 'direct-ef-1', 'tl-0000000000000004'),
    ('claude', 'm', 1, 1, '2027-01-01 12:00:00', 'agg', 'direct-ef-2', 'tl-0000000000000004');
  if (select array_agg(timestamp order by timestamp) from public.token_logs where machine_id = 'peer:ef')
     is distinct from array['2026-11-30 23:00:00', '2026-12-01 00:00:00', '2026-12-30 23:00:00', '2027-01-02 00:00:00'] then
    raise exception 'Direct write takeover crossed a day boundary';
  end if;

  -- cache_write_known：带上时原样保存，看板据此决定给不给拆分；不带时为 null，旧客户端覆盖后也回到 null。
  perform set_config('request.headers', '{"x-tokenledger-cache-provenance":"1"}', true);
  v_provenance := day18_rows -> 0 || '{"timestamp":"2026-11-20 10:00:00","cached_tokens":4}';
  for v_step in select * from (values
    (1, 'omitted', '{}'::jsonb, 1, null::boolean),
    (2, 'known', '{"cache_write_known":true}', 1, true),
    (3, 'unknown', '{"cache_write_known":false}', 1, false),
    (4, 'repeat', '{"cache_write_known":false}', 0, false),
    (5, 'legacy', '{}', 1, null),
    (6, 'legacy', '{}', 0, null)
  ) as s(step, label, extra, changed, stored) order by step loop
    if v_step.label = 'legacy' then
      perform set_config('request.headers', '{"x-client-info":"legacy"}', true);
    end if;
    -- 先写后读，分两条语句：同一条语句里的子查询看不到函数刚写入的行。
    v_registered := public.sync_shared_usage_v1('ba', relay, jsonb_build_array(v_provenance || v_step.extra), false);
    if v_registered <> v_step.changed
       or (select cache_write_known from public.token_logs where machine_id = 'peer:ba') is distinct from v_step.stored then
      raise exception 'Relay cache provenance step % (%) failed', v_step.step, v_step.label;
    end if;
    v_summary := public.get_dashboard_stats_v2('10a00000-0000-4000-8000-000000000001',
      '{"range":"custom","start":"2026-11-20","end":"2026-11-20","timezone":"UTC","machines":[],"tools":[],"models":[],"search":null,"tokenMode":"effective"}') -> 'summary';
    if (v_summary ->> 'cachedTokens')::bigint is distinct from 4
       or (v_summary ->> 'cacheReadTokens')::bigint is distinct from (case when v_step.stored then 4 end)
       or (v_summary ->> 'cacheWriteTokens')::bigint is distinct from (case when v_step.stored then 0 end) then
      raise exception 'Relay cache split step % (%) is wrong: %', v_step.step, v_step.label, v_summary;
    end if;
  end loop;
  -- 只带字段、漏带请求头：触发器会清掉标记，必须报错而不是悄悄丢失。
  foreach v_provenance in array array[v_provenance || '{"cache_write_known":true}',
    v_provenance || '{"cached_tokens":0,"cache_write_known":false}'] loop
    begin
      perform public.sync_shared_usage_v1('ba', relay, jsonb_build_array(v_provenance), false);
      raise exception 'Relay accepted cache provenance without its header';
    exception when raise_exception then
      if sqlerrm <> 'Shared usage cache provenance requires its request header' then raise; end if;
    end;
  end loop;
  perform set_config('request.headers', '', true);

  perform set_config('request.jwt.claim.sub', '10a00000-0000-4000-8000-000000000002', true);
  if exists (select 1 from public.token_logs) then raise exception 'Cross-account read'; end if;
  -- 账号 B 的 'ab' 是独立来源：设备表按 (user_id, source_id) 建键，A 的选择不该影响它。
  -- 这里必须按「全新来源插入 rows 的全部 3 行」来断言；写成 2 是因为这行是从账号 A 的
  -- 场景（那里 day17 的两行已被同日的直接写入占位、只插入 2 行）里抄过来的，
  -- 于是这条账号隔离校验其实一直在比对错误的数字。
  if public.sync_shared_usage_v1('ab', other_relay, rows, false) <> 3
     then raise exception 'Relay choice leaked across accounts'; end if;
end $$;

rollback;

-- 额度快照原因码白名单追加兜底 CLI 原因码，保留当前所有允许值。
-- 首次执行把当前白名单函数原样复制为 base，再替换原入口；重复执行时
-- 直接复用已有 base，只校验其非递归，避免把入口函数回落逻辑复制进 base 造成自递归。
do $$
declare
  v_original_name constant text := 'private.quota_snapshot_reason_valid_v1';
  v_base_name constant text := 'private.quota_snapshot_reason_base_v1';
  v_original_oid oid := pg_catalog.to_regprocedure(v_original_name || '(text)');
  v_base_oid oid := pg_catalog.to_regprocedure(v_base_name || '(text)');
  v_definition text;
  v_base_definition text;
begin
  if v_original_oid is null then
    raise exception 'quota reason whitelist function is missing';
  end if;

  if v_base_oid is null then
    v_definition := pg_catalog.pg_get_functiondef(v_original_oid);
    if pg_catalog.strpos(v_definition, v_base_name) > 0 then
      raise exception 'quota reason whitelist references base before base exists';
    end if;
    if pg_catalog.strpos(v_definition, 'CREATE OR REPLACE FUNCTION ' || v_original_name || '(') <> 1
       or (pg_catalog.length(v_definition)
         - pg_catalog.length(pg_catalog.replace(v_definition, v_original_name, '')))
         <> pg_catalog.length(v_original_name) then
      raise exception 'quota reason whitelist definition must contain exactly one function name';
    end if;
    v_definition := pg_catalog.replace(v_definition, v_original_name, v_base_name);
    if pg_catalog.strpos(v_definition, v_original_name) > 0 then
      raise exception 'quota reason whitelist base copy failed';
    end if;
    execute v_definition;
  else
    v_base_definition := pg_catalog.pg_get_functiondef(v_base_oid);
    if pg_catalog.strpos(v_base_definition, v_original_name) > 0
       or (pg_catalog.length(v_base_definition)
         - pg_catalog.length(pg_catalog.replace(v_base_definition, v_base_name, '')))
         <> pg_catalog.length(v_base_name) then
      raise exception 'quota reason base whitelist must stay non-recursive';
    end if;
  end if;
end;
$$;

create or replace function private.quota_snapshot_reason_valid_v1(p_reason text)
returns boolean
language sql
immutable
parallel safe
set search_path = ''
as $$
  select p_reason = any(array[
    'claude_fallback_cli_unavailable',
    'claude_fallback_cli_timeout',
    'claude_fallback_cli_response_invalid'
  ]::text[]) or private.quota_snapshot_reason_base_v1(p_reason);
$$;

revoke execute on function private.quota_snapshot_reason_base_v1(text)
  from public, anon, authenticated, service_role;
revoke execute on function private.quota_snapshot_reason_valid_v1(text)
  from public, anon, authenticated, service_role;

comment on function private.quota_snapshot_reason_base_v1(text)
  is '额度快照历史原因码白名单，供兜底 CLI 原因码扩展复用。';
comment on function private.quota_snapshot_reason_valid_v1(text)
  is '额度快照原因码白名单，兼容历史值并追加兜底 CLI 原因码。';

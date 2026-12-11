CREATE OR REPLACE FUNCTION public.start_agent_run(
  _auth_user_id uuid,
  _company_ids uuid[],
  _model text,
  _prompt_version text,
  _input_snapshot jsonb,
  _task_mappings jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
declare
  v_user public.users%rowtype;
  v_companies uuid[];
  v_count integer;
  v_stale integer;
  v_run_id uuid;
  v_codes text[] := '{}'::text[];
  v_ids uuid[] := '{}'::uuid[];
  v_times timestamptz[] := '{}'::timestamptz[];
  e jsonb;
  c_uuid constant text := '[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}';
begin
  if _auth_user_id is null then
    raise exception '缺少執行者身分' using errcode = '42501';
  end if;
  -- Locking the person's row makes two simultaneous starts by the same person run one after the other.
  select * into v_user from public.users u
    where u.auth_user_id = _auth_user_id and u.active for no key update;
  if not found then
    raise exception '找不到啟用中的帳號' using errcode = '42501';
  end if;
  if not public.agent_actor_has_permission(_auth_user_id, 'ai_analyze') then
    raise exception '沒有執行 AI 分析的權限' using errcode = '42501';
  end if;

  select pg_catalog.array_agg(distinct c) into v_companies from pg_catalog.unnest(_company_ids) c;
  if v_companies is null or pg_catalog.cardinality(v_companies) = 0
     or pg_catalog.array_position(v_companies, null) is not null then
    raise exception '分析必須至少涵蓋一間公司' using errcode = '22023';
  end if;
  if exists (
    select 1 from pg_catalog.unnest(v_companies) c
    where not exists (select 1 from public.agent_actor_company_ids(_auth_user_id) a where a = c)
  ) then
    raise exception '分析範圍包含沒有存取權的公司' using errcode = '42501';
  end if;

  -- Blocking states. Nothing below this block and before the final insert may run after an update here.
  update public.agent_runs r
    set status = 'unknown', finished_at = pg_catalog.now(), error_code = 'timeout',
        error_message = '執行超過 5 分鐘仍未結束，結果不明'
    where r.created_by = v_user.id and r.status = 'running'
      and r.started_at < pg_catalog.now() - interval '5 minutes';
  get diagnostics v_stale = row_count;
  if v_stale > 0 then
    return pg_catalog.jsonb_build_object('ok', false, 'code', 'timeout_marked_unknown', 'message',
      '前一次分析超過 5 分鐘仍未結束，已標記為結果不明。請先確認 AI 用量，並由管理者處理後才能再次分析。');
  end if;
  if exists (select 1 from public.agent_runs r where r.created_by = v_user.id and r.status = 'running') then
    return pg_catalog.jsonb_build_object('ok', false, 'code', 'already_running', 'message',
      '已有一次分析正在執行，請等它結束。');
  end if;
  if exists (select 1 from public.agent_runs r
             where r.created_by = v_user.id and r.status = 'unknown' and r.resolution_status is null) then
    return pg_catalog.jsonb_build_object('ok', false, 'code', 'unresolved_unknown', 'message',
      '有一次分析的結果不明，尚未處理。請先確認 AI 用量，並由管理者處理後才能再次分析。');
  end if;

  if pg_catalog.btrim(coalesce(_model, '')) = '' or pg_catalog.char_length(_model) > 100
     or pg_catalog.btrim(coalesce(_prompt_version, '')) = '' or pg_catalog.char_length(_prompt_version) > 50 then
    raise exception '缺少模型或指示版本' using errcode = '22023';
  end if;
  if _input_snapshot is null or pg_catalog.jsonb_typeof(_input_snapshot) <> 'object'
     or pg_catalog.jsonb_typeof(_input_snapshot -> 'tasks') is distinct from 'array' then
    raise exception '送出資料格式錯誤' using errcode = '22023';
  end if;
  if _input_snapshot::text ~ c_uuid then
    raise exception '送出資料不可包含資料庫編號' using errcode = '22023';
  end if;
  if _task_mappings is null or pg_catalog.jsonb_typeof(_task_mappings) <> 'array' then
    raise exception '任務對照格式錯誤' using errcode = '22023';
  end if;
  v_count := pg_catalog.jsonb_array_length(_task_mappings);
  if v_count < 1 or v_count > 300 then
    raise exception '任務對照筆數必須介於 1 到 300' using errcode = '22023';
  end if;

  for e in select x from pg_catalog.jsonb_array_elements(_task_mappings) x loop
    if pg_catalog.jsonb_typeof(e) <> 'object'
       or (select pg_catalog.count(*) from pg_catalog.jsonb_object_keys(e)) <> 3
       or pg_catalog.jsonb_typeof(e -> 'task_code') is distinct from 'string'
       or pg_catalog.jsonb_typeof(e -> 'task_id') is distinct from 'string'
       or pg_catalog.jsonb_typeof(e -> 'task_updated_at') is distinct from 'string'
       or (e ->> 'task_code') !~ '^T[0-9]{2,4}$'
       or (e ->> 'task_id') !~ ('^' || c_uuid || '$') then
      raise exception '任務對照格式錯誤' using errcode = '22023';
    end if;
    v_codes := v_codes || (e ->> 'task_code');
    v_ids := v_ids || (e ->> 'task_id')::uuid;
    begin
      v_times := v_times || (e ->> 'task_updated_at')::timestamptz;
    exception when others then
      raise exception '任務對照格式錯誤' using errcode = '22023';
    end;
  end loop;

  if (select pg_catalog.count(distinct x) from pg_catalog.unnest(v_codes) x) <> v_count then
    raise exception '任務代號重複' using errcode = '22023';
  end if;
  if (select pg_catalog.count(distinct x) from pg_catalog.unnest(v_ids) x) <> v_count then
    raise exception '同一項任務出現多個代號' using errcode = '22023';
  end if;
  if exists (select 1 from pg_catalog.unnest(v_ids) m(task_id)
             where not exists (select 1 from public.tasks t where t.id = m.task_id)) then
    raise exception '任務對照包含不存在的任務' using errcode = '22023';
  end if;
  if exists (select 1 from pg_catalog.unnest(v_ids) m(task_id) join public.tasks t on t.id = m.task_id
             where not (t.company_id = any (v_companies))) then
    raise exception '任務對照包含分析範圍以外公司的任務' using errcode = '42501';
  end if;
  if exists (select 1
             from rows from (pg_catalog.unnest(v_ids), pg_catalog.unnest(v_times)) m(task_id, ts)
             join public.tasks t on t.id = m.task_id
             where t.updated_at is distinct from m.ts) then
    raise exception '有任務在整理資料後被修改，請重新分析';
  end if;
  if exists (select 1 from pg_catalog.unnest(v_companies) c
             where not exists (select 1 from pg_catalog.unnest(v_ids) m(task_id)
                               join public.tasks t on t.id = m.task_id where t.company_id = c)) then
    raise exception '分析範圍包含沒有任務的公司' using errcode = '22023';
  end if;
  if pg_catalog.jsonb_array_length(_input_snapshot -> 'tasks') <> v_count
     or exists (select 1 from pg_catalog.jsonb_array_elements(_input_snapshot -> 'tasks') s
                where pg_catalog.jsonb_typeof(s) <> 'object' or (s ->> 'task') is null
                   or not ((s ->> 'task') = any (v_codes)))
     or (select pg_catalog.count(distinct s ->> 'task')
         from pg_catalog.jsonb_array_elements(_input_snapshot -> 'tasks') s) <> v_count then
    raise exception '送出資料與任務對照不一致' using errcode = '22023';
  end if;

  begin
    insert into public.agent_runs (created_by, created_by_name, model, prompt_version, input_snapshot)
      values (v_user.id, v_user.name, pg_catalog.btrim(_model), pg_catalog.btrim(_prompt_version), _input_snapshot)
      returning id into v_run_id;
  exception when unique_violation then
    return pg_catalog.jsonb_build_object('ok', false, 'code', 'already_running', 'message',
      '已有一次分析正在執行，請等它結束。');
  end;
  insert into public.agent_run_companies (agent_run_id, company_id)
    select v_run_id, c from pg_catalog.unnest(v_companies) c;
  insert into public.agent_run_keys (agent_run_id, task_code, task_id, task_updated_at)
    select v_run_id, m.code, m.task_id, m.ts
    from rows from (pg_catalog.unnest(v_codes), pg_catalog.unnest(v_ids), pg_catalog.unnest(v_times)) m(code, task_id, ts);

  return pg_catalog.jsonb_build_object('ok', true, 'run_id', v_run_id);
end
$$;
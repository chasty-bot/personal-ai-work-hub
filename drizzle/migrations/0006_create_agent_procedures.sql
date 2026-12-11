-- Stage E step 3: procedures that write agent runs, and read access to run history.

ALTER TABLE public.ai_suggestions
  ADD COLUMN agent_run_id uuid REFERENCES public.agent_runs(id) ON DELETE SET NULL;
CREATE INDEX ai_suggestions_agent_run_id_idx
  ON public.ai_suggestions (agent_run_id) WHERE agent_run_id IS NOT NULL;

ALTER TABLE public.agent_logs
  ADD COLUMN agent_run_id uuid REFERENCES public.agent_runs(id) ON DELETE SET NULL;
CREATE INDEX agent_logs_agent_run_id_idx
  ON public.agent_logs (agent_run_id) WHERE agent_run_id IS NOT NULL;

ALTER TABLE public.agent_logs DROP CONSTRAINT agent_logs_action_check;
ALTER TABLE public.agent_logs ADD CONSTRAINT agent_logs_action_check
  CHECK (action IN ('proposed', 'approved', 'rejected', 'resolved'));

-- Internal helpers. They mirror has_permission() and user_company_ids() for an identity that the
-- server verified and passed in, because the procedures run without a signed-in database session.
CREATE FUNCTION public.agent_actor_has_permission(_auth_user_id uuid, _key text)
RETURNS boolean
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
  select exists (
    select 1 from public.users u left join public.positions p on p.id = u.position_id
    where u.auth_user_id = _auth_user_id and u.active
      and (public.has_role(_auth_user_id, 'admin'::public.app_role)
           or _key = any (coalesce(p.permissions, '{}'::text[])))
  )
$$;

CREATE FUNCTION public.agent_actor_company_ids(_auth_user_id uuid)
RETURNS SETOF uuid
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
  select c.id from public.companies c where public.has_role(_auth_user_id, 'admin'::public.app_role)
  union
  select uc.company_id from public.user_companies uc join public.users u on u.id = uc.user_id
  where u.auth_user_id = _auth_user_id and u.active
$$;

CREATE FUNCTION public.is_valid_date(p text)
RETURNS boolean
LANGUAGE plpgsql
IMMUTABLE
SET search_path = ''
AS $$
begin
  if p is null or p !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
    return false;
  end if;
  perform pg_catalog.make_date(
    pg_catalog.substr(p, 1, 4)::integer, pg_catalog.substr(p, 6, 2)::integer, pg_catalog.substr(p, 9, 2)::integer);
  return true;
exception when others then
  return false;
end
$$;

REVOKE ALL ON FUNCTION public.agent_actor_has_permission(uuid, text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.agent_actor_company_ids(uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.is_valid_date(text) FROM PUBLIC, anon, authenticated, service_role;

-- Who may read one run: the person who ran it or a log viewer, and in both cases only with
-- access to every company the run covers. A run with no company link is readable by nobody.
CREATE FUNCTION public.can_view_agent_run(p_run_id uuid)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
declare
  v_auth_uid uuid := auth.uid();
  v_user_id uuid;
  v_created_by uuid;
begin
  if v_auth_uid is null or p_run_id is null then
    return false;
  end if;
  select u.id into v_user_id from public.users u where u.auth_user_id = v_auth_uid and u.active;
  if v_user_id is null then
    return false;
  end if;
  if not exists (select 1 from public.agent_run_companies arc where arc.agent_run_id = p_run_id) then
    return false;
  end if;
  if public.has_role(v_auth_uid, 'admin'::public.app_role) then
    return true;
  end if;
  select ar.created_by into v_created_by from public.agent_runs ar where ar.id = p_run_id;
  if not found then
    return false;
  end if;
  if (v_created_by is null or v_created_by <> v_user_id) and not public.has_permission('log_view') then
    return false;
  end if;
  if exists (
    select 1 from public.agent_run_companies arc
    where arc.agent_run_id = p_run_id
      and not exists (select 1 from public.user_company_ids() ucid where ucid = arc.company_id)
  ) then
    return false;
  end if;
  return true;
end
$$;

REVOKE ALL ON FUNCTION public.can_view_agent_run(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_view_agent_run(uuid) TO authenticated, service_role;

GRANT SELECT ON public.agent_runs, public.agent_run_companies TO authenticated;

CREATE POLICY "Runners and log viewers read runs within all their companies"
  ON public.agent_runs FOR SELECT TO authenticated
  USING (public.can_view_agent_run(id));

CREATE POLICY "Runners and log viewers read run companies within all their companies"
  ON public.agent_run_companies FOR SELECT TO authenticated
  USING (public.can_view_agent_run(agent_run_id));

-- Starts one analysis run. Blocking states are returned (never raised) so that marking a
-- timed-out run as unknown is committed.
CREATE FUNCTION public.start_agent_run(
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
  if exists (select 1 from pg_catalog.unnest(v_ids, v_times) m(task_id, ts) join public.tasks t on t.id = m.task_id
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
    select v_run_id, m.code, m.task_id, m.ts from pg_catalog.unnest(v_codes, v_ids, v_times) m(code, task_id, ts);

  return pg_catalog.jsonb_build_object('ok', true, 'run_id', v_run_id);
end
$$;

-- Stores a finished analysis. Malformed output raises and leaves nothing behind; a suggestion
-- whose task changed, vanished, left the run's companies or already has the same pending
-- suggestion is skipped and counted.
CREATE FUNCTION public.complete_agent_run(
  _run_id uuid,
  _auth_user_id uuid,
  _raw_response text,
  _summary text,
  _input_tokens integer,
  _output_tokens integer,
  _request_id text,
  _suggestions jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
declare
  v_user public.users%rowtype;
  r public.agent_runs%rowtype;
  k public.agent_run_keys%rowtype;
  t public.tasks%rowtype;
  v_companies uuid[];
  s jsonb;
  v_code text;
  v_type text;
  v_reason text;
  v_change jsonb;
  v_value text;
  v_due date;
  v_pair text;
  v_seen text[] := '{}'::text[];
  v_discard text;
  v_title text;
  v_stored jsonb;
  v_suggestion_id uuid;
  v_created integer := 0;
  v_discarded integer := 0;
  v_reasons jsonb := '{}'::jsonb;
  v_summary text := pg_catalog.btrim(coalesce(_summary, ''));
  c_uuid constant text := '[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}';
begin
  if _auth_user_id is null or _run_id is null then
    raise exception '缺少執行者身分或執行紀錄' using errcode = '42501';
  end if;
  select * into v_user from public.users u where u.auth_user_id = _auth_user_id and u.active;
  if not found then
    raise exception '找不到啟用中的帳號' using errcode = '42501';
  end if;

  select * into r from public.agent_runs a where a.id = _run_id for update;
  if not found or r.created_by is distinct from v_user.id then
    raise exception '找不到這筆執行紀錄' using errcode = '42501';
  end if;
  if r.status <> 'running' then
    raise exception '這筆執行紀錄已經結束，不會重複寫入';
  end if;
  if not public.agent_actor_has_permission(_auth_user_id, 'ai_analyze') then
    raise exception '沒有執行 AI 分析的權限' using errcode = '42501';
  end if;
  select pg_catalog.array_agg(arc.company_id) into v_companies
    from public.agent_run_companies arc where arc.agent_run_id = r.id;
  if v_companies is null then
    raise exception '這筆執行紀錄沒有涵蓋任何公司';
  end if;
  if exists (
    select 1 from pg_catalog.unnest(v_companies) c
    where not exists (select 1 from public.agent_actor_company_ids(_auth_user_id) a where a = c)
  ) then
    raise exception '已沒有這次分析涵蓋公司的存取權' using errcode = '42501';
  end if;

  if _raw_response is null or pg_catalog.char_length(_raw_response) > 200000 then
    raise exception 'AI 回傳內容缺少或過長' using errcode = '22023';
  end if;
  if v_summary = '' or pg_catalog.char_length(v_summary) > 1000 or v_summary ~ c_uuid then
    raise exception '摘要缺少、過長或包含資料庫編號' using errcode = '22023';
  end if;
  if _request_id is not null and pg_catalog.char_length(_request_id) > 200 then
    raise exception '請求編號過長' using errcode = '22023';
  end if;
  if _suggestions is null or pg_catalog.jsonb_typeof(_suggestions) <> 'array' then
    raise exception '建議格式錯誤' using errcode = '22023';
  end if;
  if pg_catalog.jsonb_array_length(_suggestions) > 10 then
    raise exception '建議超過 10 筆' using errcode = '22023';
  end if;

  for s in select x from pg_catalog.jsonb_array_elements(_suggestions) x loop
    -- Structure and allowed values: any violation fails the whole run.
    if pg_catalog.jsonb_typeof(s) <> 'object'
       or (select pg_catalog.count(*) from pg_catalog.jsonb_object_keys(s)) <> 4
       or not (s ?& array['task_code', 'type', 'reason', 'change'])
       or pg_catalog.jsonb_typeof(s -> 'task_code') <> 'string'
       or pg_catalog.jsonb_typeof(s -> 'type') <> 'string'
       or pg_catalog.jsonb_typeof(s -> 'reason') <> 'string' then
      raise exception '建議的欄位不符合規定' using errcode = '22023';
    end if;
    v_code := s ->> 'task_code';
    v_type := s ->> 'type';
    v_reason := pg_catalog.btrim(s ->> 'reason');
    v_change := s -> 'change';
    if v_code !~ '^T[0-9]{2,4}$' then
      raise exception '建議的任務代號格式錯誤' using errcode = '22023';
    end if;
    if v_type not in ('priority', 'reminder', 'reschedule', 'status') then
      raise exception '建議類型不在允許範圍' using errcode = '22023';
    end if;
    if v_reason = '' or pg_catalog.char_length(v_reason) > 500 or v_reason ~ c_uuid then
      raise exception '建議理由缺少、過長或包含資料庫編號' using errcode = '22023';
    end if;

    v_value := null;
    v_due := null;
    if v_type = 'reminder' then
      if pg_catalog.jsonb_typeof(v_change) <> 'null' then
        raise exception '提醒類建議不可帶有變更內容' using errcode = '22023';
      end if;
      v_stored := null;
    else
      if pg_catalog.jsonb_typeof(v_change) <> 'object'
         or (select pg_catalog.count(*) from pg_catalog.jsonb_object_keys(v_change)) <> 1 then
        raise exception '建議的變更內容不符合規定' using errcode = '22023';
      end if;
      if v_type = 'priority' then
        if pg_catalog.jsonb_typeof(v_change -> 'priority') is distinct from 'string'
           or (v_change ->> 'priority') not in ('high', 'medium', 'low') then
          raise exception '優先程度建議的內容不符合規定' using errcode = '22023';
        end if;
        v_value := v_change ->> 'priority';
        v_stored := pg_catalog.jsonb_build_object('priority', v_value);
      elsif v_type = 'status' then
        if pg_catalog.jsonb_typeof(v_change -> 'status') is distinct from 'string'
           or (v_change ->> 'status') not in ('pending', 'in_progress', 'review', 'done', 'paused') then
          raise exception '狀態建議的內容不符合規定' using errcode = '22023';
        end if;
        v_value := v_change ->> 'status';
        v_stored := pg_catalog.jsonb_build_object('status', v_value);
      else
        if pg_catalog.jsonb_typeof(v_change -> 'dueDate') is distinct from 'string'
           or not public.is_valid_date(v_change ->> 'dueDate') then
          raise exception '期限建議的日期不是有效日期' using errcode = '22023';
        end if;
        v_value := v_change ->> 'dueDate';
        v_due := v_value::date;
        v_stored := pg_catalog.jsonb_build_object('dueDate', v_value);
      end if;
    end if;

    select * into k from public.agent_run_keys x where x.agent_run_id = r.id and x.task_code = v_code;
    if not found then
      raise exception '建議引用了這次分析沒有的任務代號' using errcode = '22023';
    end if;

    -- From here on the suggestion is well formed; what follows depends on the task's current state.
    v_discard := null;
    v_pair := v_code || ':' || v_type;
    if v_pair = any (v_seen) then
      v_discard := 'duplicate_in_response';
    else
      v_seen := v_seen || v_pair;
      if k.task_id is null then
        v_discard := 'task_missing';
      else
        select * into t from public.tasks x where x.id = k.task_id for no key update;
        if not found then
          v_discard := 'task_missing';
        elsif not (t.company_id = any (v_companies)) then
          v_discard := 'out_of_scope';
        elsif t.updated_at is distinct from k.task_updated_at then
          v_discard := 'task_changed';
        else
          -- The task is exactly what AI was shown, so a change to its present value is a malformed answer.
          if (v_type = 'priority' and v_value = t.priority)
             or (v_type = 'status' and v_value = t.status)
             or (v_type = 'reschedule' and v_due = t.due_date) then
            raise exception '建議的內容與任務現況相同' using errcode = '22023';
          end if;
          if v_type = 'reschedule' and v_due < t.start_date then
            v_discard := 'due_before_start';
          elsif exists (select 1 from public.ai_suggestions x
                        where x.task_id = t.id and x.type = v_type and x.status = 'pending') then
            v_discard := 'duplicate_pending';
          end if;
        end if;
      end if;
    end if;

    if v_discard is not null then
      v_discarded := v_discarded + 1;
      v_reasons := pg_catalog.jsonb_set(v_reasons, array[v_discard],
        pg_catalog.to_jsonb(coalesce((v_reasons ->> v_discard)::integer, 0) + 1));
      continue;
    end if;

    v_title := case v_type
      when 'priority' then '將「' || t.title || '」的優先程度調為' ||
        case v_value when 'high' then '高' when 'medium' then '中' else '低' end
      when 'status' then '將「' || t.title || '」的狀態改為「' ||
        case v_value when 'pending' then '待處理' when 'in_progress' then '進行中'
          when 'review' then '待確認' when 'done' then '已完成' else '暫停' end || '」'
      when 'reschedule' then '將「' || t.title || '」的截止日期改為 ' || pg_catalog.to_char(v_due, 'YYYY/MM/DD')
      else '提醒處理「' || t.title || '」'
    end;

    insert into public.ai_suggestions (type, title, reason, task_id, company_id, change, status, agent_run_id)
      values (v_type, v_title, v_reason, t.id, t.company_id, v_stored, 'pending', r.id)
      returning id into v_suggestion_id;
    insert into public.agent_logs
      (suggestion_id, task_id, company_id, title, action, actor_id, actor_name, result, agent_run_id)
      values (v_suggestion_id, t.id, t.company_id, v_title, 'proposed', null, 'AI 助理', '等待管理者核准', r.id);
    v_created := v_created + 1;
  end loop;

  update public.agent_runs a
    set status = 'success', finished_at = pg_catalog.now(), raw_response = _raw_response, summary = v_summary,
        input_tokens = _input_tokens, output_tokens = _output_tokens, request_id = _request_id,
        suggestions_created = v_created, suggestions_discarded = v_discarded, discard_reasons = v_reasons
    where a.id = r.id;

  return pg_catalog.jsonb_build_object('ok', true, 'suggestions_created', v_created,
    'suggestions_discarded', v_discarded, 'discard_reasons', v_reasons);
end
$$;

-- Closes a running run as failed or unknown. Never writes suggestions.
CREATE FUNCTION public.fail_agent_run(
  _run_id uuid,
  _auth_user_id uuid,
  _status text,
  _error_code text,
  _error_message text,
  _raw_response text,
  _input_tokens integer,
  _output_tokens integer,
  _request_id text
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
declare
  v_user_id uuid;
  r public.agent_runs%rowtype;
begin
  if _auth_user_id is null or _run_id is null then
    raise exception '缺少執行者身分或執行紀錄' using errcode = '42501';
  end if;
  select u.id into v_user_id from public.users u where u.auth_user_id = _auth_user_id and u.active;
  if v_user_id is null then
    raise exception '找不到啟用中的帳號' using errcode = '42501';
  end if;
  if _status is null or _status not in ('failed', 'unknown') then
    raise exception '結案狀態只能是失敗或結果不明' using errcode = '22023';
  end if;
  if _error_code is null or _error_code !~ '^[a-z0-9_]{1,60}$' then
    raise exception '缺少錯誤代碼' using errcode = '22023';
  end if;
  if (_raw_response is not null and pg_catalog.char_length(_raw_response) > 200000)
     or (_request_id is not null and pg_catalog.char_length(_request_id) > 200) then
    raise exception '回傳內容或請求編號過長' using errcode = '22023';
  end if;

  select * into r from public.agent_runs a where a.id = _run_id for update;
  if not found or r.created_by is distinct from v_user_id then
    raise exception '找不到這筆執行紀錄' using errcode = '42501';
  end if;
  if r.status <> 'running' then
    raise exception '這筆執行紀錄已經結束，不可再次結案';
  end if;

  update public.agent_runs a
    set status = _status, finished_at = pg_catalog.now(), error_code = _error_code,
        error_message = nullif(pg_catalog.left(pg_catalog.btrim(coalesce(_error_message, '')), 500), ''),
        raw_response = _raw_response, input_tokens = _input_tokens, output_tokens = _output_tokens,
        request_id = _request_id
    where a.id = r.id;
  return true;
end
$$;

-- An admin records what was found about an unknown run. The run stays unknown.
CREATE FUNCTION public.resolve_unknown_agent_run(
  _run_id uuid,
  _auth_user_id uuid,
  _resolution_status text,
  _resolution_reason text
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
declare
  v_user public.users%rowtype;
  r public.agent_runs%rowtype;
  v_reason text := pg_catalog.btrim(coalesce(_resolution_reason, ''));
begin
  if _auth_user_id is null or _run_id is null then
    raise exception '缺少處理者身分或執行紀錄' using errcode = '42501';
  end if;
  select * into v_user from public.users u where u.auth_user_id = _auth_user_id and u.active;
  if not found or not public.has_role(_auth_user_id, 'admin'::public.app_role) then
    raise exception '只有管理者可以處理結果不明的分析' using errcode = '42501';
  end if;
  if _resolution_status is null or _resolution_status not in ('no_charge_confirmed', 'charged_confirmed') then
    raise exception '處理結果只能是「已確認未計費」或「已確認可能計費」' using errcode = '22023';
  end if;
  if pg_catalog.char_length(v_reason) < 10 or pg_catalog.char_length(v_reason) > 500 then
    raise exception '處理原因需為 10 到 500 個字' using errcode = '22023';
  end if;

  select * into r from public.agent_runs a where a.id = _run_id for update;
  if not found then
    raise exception '找不到這筆執行紀錄';
  end if;
  if r.status <> 'unknown' then
    raise exception '只有結果不明的執行紀錄可以人工處理';
  end if;
  if r.resolution_status is not null then
    raise exception '這筆執行紀錄已經處理過，不可覆寫';
  end if;

  update public.agent_runs a
    set resolution_status = _resolution_status, resolved_by = v_user.id,
        resolved_at = pg_catalog.now(), resolution_reason = v_reason
    where a.id = r.id;

  insert into public.agent_logs (company_id, title, action, actor_id, actor_name, result, agent_run_id)
    select arc.company_id, '人工處理結果不明的 AI 分析', 'resolved', v_user.id, v_user.name,
           '原始狀態：結果不明；處理結果：' ||
           case _resolution_status when 'no_charge_confirmed' then '已確認未計費' else '已確認可能計費' end ||
           '；原因：' || v_reason,
           r.id
    from public.agent_run_companies arc where arc.agent_run_id = r.id;
  return true;
end
$$;

REVOKE ALL ON FUNCTION public.start_agent_run(uuid, uuid[], text, text, jsonb, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.complete_agent_run(uuid, uuid, text, text, integer, integer, text, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fail_agent_run(uuid, uuid, text, text, text, text, integer, integer, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.resolve_unknown_agent_run(uuid, uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.start_agent_run(uuid, uuid[], text, text, jsonb, jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.complete_agent_run(uuid, uuid, text, text, integer, integer, text, jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.fail_agent_run(uuid, uuid, text, text, text, text, integer, integer, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.resolve_unknown_agent_run(uuid, uuid, text, text) TO service_role;

COMMENT ON FUNCTION public.start_agent_run(uuid, uuid[], text, text, jsonb, jsonb) IS 'Server only. Starts one AI analysis run for a server-verified person; blocking states are returned, not raised.';
COMMENT ON FUNCTION public.complete_agent_run(uuid, uuid, text, text, integer, integer, text, jsonb) IS 'Server only. Validates AI suggestions and stores them, their logs and the run result in one transaction.';
COMMENT ON FUNCTION public.fail_agent_run(uuid, uuid, text, text, text, text, integer, integer, text) IS 'Server only. Closes a running run as failed or unknown.';
COMMENT ON FUNCTION public.resolve_unknown_agent_run(uuid, uuid, text, text) IS 'Server only. An admin records the outcome of checking an unknown run; the run stays unknown.';
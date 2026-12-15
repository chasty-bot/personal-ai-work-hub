-- Stage E step 3 (C2): an admin closes analysis runs that are still running, are older than the
-- given number of minutes and were started by a person who has since been deactivated.
-- Out of scope on purpose: runs whose starter was deleted (created_by is null), runs of active
-- people, finished runs, and runs with no company link. Adds one function; changes no table.

CREATE FUNCTION public.clean_stale_deactivated_agent_runs(
  _auth_user_id uuid,
  _target_run_id uuid DEFAULT NULL,
  _stale_minutes integer DEFAULT 5
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
declare
  v_admin public.users%rowtype;
  v_cutoff timestamptz;
  v_user_ids uuid[];
  v_ids uuid[];
  v_count integer;
  v_logged_runs integer;
  v_expected integer;
  v_inserted integer;
  v_missing integer;
  v_unexpected integer;
  c_title constant text := '系統清理：已停用人員的逾時 AI 分析';
  c_result constant text :=
    '原始狀態：執行中；發起人已停用且超過逾時門檻，由管理者執行系統清理並標記為結果不明。此紀錄不代表已確認計費結果。';
  c_error constant text := '發起人已停用且執行逾時未結束，結果不明';
begin
  if _auth_user_id is null then
    raise exception '缺少處理者身分' using errcode = '42501';
  end if;
  if _stale_minutes is null or _stale_minutes < 5 or _stale_minutes > 1440 then
    raise exception '逾時分鐘數必須介於 5 到 1440' using errcode = '22023';
  end if;

  select * into v_admin from public.users u where u.auth_user_id = _auth_user_id and u.active;
  if not found or not public.has_role(_auth_user_id, 'admin'::public.app_role) then
    raise exception '只有管理者可以清理已停用人員的逾時分析' using errcode = '42501';
  end if;

  v_cutoff := pg_catalog.now() - pg_catalog.make_interval(mins => _stale_minutes);

  -- Statement 1: lock the deactivated starters first (people before runs, the same order as
  -- delete_member). A person holds at most one running run, so this is at most 50 people.
  with locked_users as (
    select u.id
    from public.users u
    join public.agent_runs r on r.created_by = u.id
    where u.active = false
      and r.status = 'running'
      and r.started_at < v_cutoff
      and (_target_run_id is null or r.id = _target_run_id)
      and exists (select 1 from public.agent_run_companies arc where arc.agent_run_id = r.id)
    order by r.started_at asc, r.id asc
    limit 50
    for share of u
  )
  select pg_catalog.array_agg(lu.id) into v_user_ids from locked_users lu;

  if v_user_ids is null then
    return pg_catalog.jsonb_build_object('ok', true, 'cleaned_count', 0, 'cleaned_run_ids', '[]'::jsonb);
  end if;

  -- Statement 2: lock the runs of those people, close them, write one log per covered company
  -- and compare what was written with what was expected. One statement, so it is all or nothing.
  with candidates as (
    select r.id
    from public.agent_runs r
    where r.created_by = any (v_user_ids)
      and r.status = 'running'
      and r.started_at < v_cutoff
      and (_target_run_id is null or r.id = _target_run_id)
      and exists (select 1 from public.agent_run_companies arc where arc.agent_run_id = r.id)
    order by r.started_at asc, r.id asc
    limit 50
    for update of r
  ),
  updated as (
    update public.agent_runs a
      set status = 'unknown', finished_at = pg_catalog.now(),
          error_code = 'timeout_deactivated', error_message = c_error
    from candidates c
    where a.id = c.id and a.status = 'running'
    returning a.id
  ),
  expected as (
    select arc.agent_run_id, arc.company_id
    from updated up
    join public.agent_run_companies arc on arc.agent_run_id = up.id
  ),
  inserted as (
    insert into public.agent_logs (company_id, title, action, actor_id, actor_name, result, agent_run_id)
    select e.company_id, c_title, 'resolved', v_admin.id, v_admin.name, c_result, e.agent_run_id
    from expected e
    returning agent_run_id, company_id
  )
  select
    coalesce(pg_catalog.array_agg(up.id order by up.id), array[]::uuid[]),
    pg_catalog.count(*)::integer,
    (select pg_catalog.count(distinct i.agent_run_id)::integer from inserted i),
    (select pg_catalog.count(*)::integer from expected e2),
    (select pg_catalog.count(*)::integer from inserted i2),
    (select pg_catalog.count(*)::integer from (
       select e3.agent_run_id, e3.company_id from expected e3
       except
       select i3.agent_run_id, i3.company_id from inserted i3) m),
    (select pg_catalog.count(*)::integer from (
       select i4.agent_run_id, i4.company_id from inserted i4
       except
       select e4.agent_run_id, e4.company_id from expected e4) x)
  into v_ids, v_count, v_logged_runs, v_expected, v_inserted, v_missing, v_unexpected
  from updated up;

  -- Guards against a future trigger or rule on agent_logs that drops or rewrites a row without
  -- raising. An insert that fails outright has already rolled the statement back.
  if v_logged_runs <> v_count or v_expected <> v_inserted or v_missing > 0 or v_unexpected > 0 then
    raise exception '稽核紀錄與清理結果不一致，已取消清理' using errcode = 'XX000';
  end if;

  return pg_catalog.jsonb_build_object(
    'ok', true, 'cleaned_count', v_count, 'cleaned_run_ids', pg_catalog.to_jsonb(v_ids));
end
$$;

REVOKE ALL ON FUNCTION public.clean_stale_deactivated_agent_runs(uuid, uuid, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.clean_stale_deactivated_agent_runs(uuid, uuid, integer) TO service_role;

COMMENT ON FUNCTION public.clean_stale_deactivated_agent_runs(uuid, uuid, integer) IS 'Server only. An admin closes stale running runs of deactivated people as unknown (timeout_deactivated), at most 50 per call, with one resolved log per covered company.';

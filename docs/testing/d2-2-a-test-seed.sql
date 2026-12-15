-- D2-2-A test seed. For the isolated TEST backend only. Never run against the live project
-- (ref yhscqlflqsshieosknbq). Nothing in this repository runs it, and it has not been run anywhere.
--
-- Plain SQL: one DO block, so it needs no psql and runs in any SQL executor. A DO block is a single
-- statement, so either every row below is written or none is. It returns no rows and prints no
-- value. It creates no sign-in account, calls no function of the app (no link_user_account, no
-- RPC) and changes no table definition, policy, function or trigger.
--
-- BEFORE RUNNING (see docs/testing/D2-2-A-isolated-backend-setup.md, section 6.4):
--   1. Confirm the connection target is the test backend, not the live one.
--   2. Replace the six placeholder addresses in the "TEST ACCOUNT E-MAILS" block below, in a
--      private copy of this file. Never commit the copy, never paste the addresses into a chat.
--      They must be the addresses of test accounts the tester owns in the TEST sign-in tenant.
--   3. Run the whole file as one statement.
--
-- Safe to run again: fixed ids, every write is an upsert or a replace of this seed's own rows.
-- A second run with the same addresses changes nothing. If a person's address changes, that
-- person's sign-in link (auth_user_id) is cleared, so no link to the earlier account is left; the
-- link is made again at that person's next sign-in. Rows this seed did not create are never
-- updated or deleted.

do $seed$
declare
  -- ===== TEST ACCOUNT E-MAILS: the only place to edit ======================================
  c_admin_email     constant text := 'replace-admin@d2-seed-placeholder.invalid';
  c_analyst_email   constant text := 'replace-analyst@d2-seed-placeholder.invalid';
  c_viewer_email    constant text := 'replace-viewer@d2-seed-placeholder.invalid';
  c_inactive_email  constant text := 'replace-inactive@d2-seed-placeholder.invalid';
  c_nocompany_email constant text := 'replace-nocompany@d2-seed-placeholder.invalid';
  c_manager_email   constant text := 'replace-manager@d2-seed-placeholder.invalid';
  -- =========================================================================================

  -- Companies (all invented). d2c0 is the marker; d2c3 has no test person other than the admin.
  c_marker   constant uuid := '00000000-0000-4000-8000-00000000d2c0';
  c_clinic_a constant uuid := '00000000-0000-4000-8000-00000000d2c1';
  c_clinic_b constant uuid := '00000000-0000-4000-8000-00000000d2c2';
  c_company  constant uuid := '00000000-0000-4000-8000-00000000d2c3';
  -- Positions.
  p_analyst constant uuid := '00000000-0000-4000-8000-00000000d2a1'; -- ai_analyze, log_view
  p_viewer  constant uuid := '00000000-0000-4000-8000-00000000d2a2'; -- log_view
  p_manager constant uuid := '00000000-0000-4000-8000-00000000d2a3'; -- management, no ai_analyze
  -- People.
  u_admin     constant uuid := '00000000-0000-4000-8000-00000000d2b1';
  u_analyst   constant uuid := '00000000-0000-4000-8000-00000000d2b2';
  u_viewer    constant uuid := '00000000-0000-4000-8000-00000000d2b3';
  u_inactive  constant uuid := '00000000-0000-4000-8000-00000000d2b4';
  u_nocompany constant uuid := '00000000-0000-4000-8000-00000000d2b5';
  u_manager   constant uuid := '00000000-0000-4000-8000-00000000d2b6';

  v_people uuid[] := array[u_admin, u_analyst, u_viewer, u_inactive, u_nocompany, u_manager];
  v_emails text[] := array[
    lower(btrim(c_admin_email)), lower(btrim(c_analyst_email)), lower(btrim(c_viewer_email)),
    lower(btrim(c_inactive_email)), lower(btrim(c_nocompany_email)), lower(btrim(c_manager_email))];
begin
  -- Checks before any write. Messages never contain an address.
  if exists (select 1 from unnest(v_emails) e
             where e is null or e like '%.invalid' or e like 'replace-%') then
    raise exception 'D2 seed refused: replace all six placeholder e-mail addresses first';
  end if;
  if exists (select 1 from unnest(v_emails) e where e !~ '^[^\s@]+@[^\s@]+\.[^\s@]+$') then
    raise exception 'D2 seed refused: a test e-mail address is not a valid address';
  end if;
  if (select count(distinct e) from unnest(v_emails) e) <> 6 then
    raise exception 'D2 seed refused: the six test e-mail addresses must differ';
  end if;
  -- A database holding people other than invented demo rows (@example.com) and this seed's own
  -- rows is not a fresh test database. This is a second line of defence only: whether the live
  -- database fails it has not been checked, so step 1 above is still required.
  if exists (select 1 from public.users u
             where u.id <> all (v_people) and lower(u.email) not like '%@example.com') then
    raise exception 'D2 seed refused: this database holds people who are not demo or test rows';
  end if;
  if exists (select 1 from public.users u
             where u.id <> all (v_people) and lower(u.email) = any (v_emails)) then
    raise exception 'D2 seed refused: a test e-mail address is already used by another person';
  end if;

  -- Companies. The marker is inactive and holds no work; it only proves which database was reached.
  insert into public.companies (id, name, kind, active) values
    (c_marker,   'D2 測試環境標記（非真實公司）', 'company', false),
    (c_clinic_a, 'D2 測試診所甲（虛構）',         'clinic',  true),
    (c_clinic_b, 'D2 測試診所乙（虛構）',         'clinic',  true),
    (c_company,  'D2 測試公司丙（虛構）',         'company', true)
  on conflict (id) do update
    set name = excluded.name, kind = excluded.kind, active = excluded.active;

  insert into public.positions (id, name, permissions) values
    (p_analyst, 'D2 測試分析員', '{ai_analyze,log_view}'),
    (p_viewer,  'D2 測試檢視員', '{log_view}'),
    (p_manager, 'D2 測試管理類人員',
     '{task_edit,task_delete,member_manage,ai_approve,log_view}')
  on conflict (id) do update set name = excluded.name, permissions = excluded.permissions;

  -- People. auth_user_id is never set here: only a real sign-in links an account. It is kept when
  -- the address is unchanged and cleared when the address changes.
  insert into public.users as u (id, name, email, position_id, active) values
    (u_admin,     'D2 測試管理者',       v_emails[1], p_viewer,  true),
    (u_analyst,   'D2 測試分析員',       v_emails[2], p_analyst, true),
    (u_viewer,    'D2 測試檢視員',       v_emails[3], p_viewer,  true),
    (u_inactive,  'D2 測試停用人員',     v_emails[4], p_analyst, false),
    (u_nocompany, 'D2 測試無公司分析員', v_emails[5], p_analyst, true),
    (u_manager,   'D2 測試管理類人員',   v_emails[6], p_manager, true)
  on conflict (id) do update
    set name = excluded.name, position_id = excluded.position_id, active = excluded.active,
        auth_user_id = case when lower(u.email) = excluded.email then u.auth_user_id end,
        email = excluded.email;

  -- Roles and company links of the six test people only: replaced, so a re-run leaves no old row.
  delete from public.user_roles where user_id = any (v_people);
  insert into public.user_roles (user_id, role) values
    (u_admin, 'admin'), (u_analyst, 'user'), (u_viewer, 'user'),
    (u_inactive, 'user'), (u_nocompany, 'user'), (u_manager, 'user');

  delete from public.user_companies where user_id = any (v_people);
  insert into public.user_companies (user_id, company_id) values
    (u_analyst,  c_clinic_a), (u_analyst,  c_clinic_b),
    (u_viewer,   c_clinic_a), (u_viewer,   c_marker),
    (u_inactive, c_clinic_a),
    (u_manager,  c_clinic_a), (u_manager,  c_clinic_b), (u_manager, c_marker);
  -- No row for u_admin (an admin reads every company by rule) and none for u_nocompany (the case
  -- under test). The marker is linked only to people without ai_analyze, so it never enters the
  -- analysis scope of a non-admin account.
end
$seed$;

-- D2-2-A test seed. For the isolated TEST backend only. Never run against the live project
-- (ref yhscqlflqsshieosknbq). Nothing in this repository runs it, and it has never been run: its
-- syntax has been parsed, its behaviour on a real database has not been checked.
--
-- Plain SQL: one DO block, so it needs no psql and runs in any SQL executor. A DO block is a single
-- statement, so either every row below is written or none is. It returns no rows and prints no
-- value. It creates no sign-in account, calls no function of the app (no link_user_account, no
-- RPC) and changes no table definition, policy, function or trigger. It contains no UPDATE, no
-- DELETE, no ON CONFLICT and no MERGE, and it never writes auth_user_id.
--
-- BEFORE RUNNING (see docs/testing/D2-2-A-isolated-backend-setup.md, section 6.4):
--   1. Confirm the connection target is the test backend, not the live one.
--   2. Replace the six placeholder addresses in the "TEST ACCOUNT E-MAILS" block below, in a
--      private copy of this file. Never commit the copy, never paste the addresses into a chat.
--      They must be the addresses of test accounts the tester owns in the TEST sign-in tenant.
--   3. Run the whole file as one statement.
--
-- FRESH ONLY. The seed has no column in which to record that it created a row, and it must not
-- add one, so it can never prove that an existing row is its own. It therefore writes only when
-- none of its 13 fixed ids exists and the six people ids carry no role or company link. If any
-- one of them exists, whatever its content, the seed refuses and writes nothing. It changes no
-- existing row.
-- It follows that the seed runs once per backend and cannot be re-run in place. To start again,
-- delete the whole isolated test backend and run the seed on a new, empty one. No statement that
-- removes the fixed ids is provided, here or in the document.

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

  v_companies uuid[] := array[c_marker, c_clinic_a, c_clinic_b, c_company];
  v_positions uuid[] := array[p_analyst, p_viewer, p_manager];
  v_people    uuid[] := array[u_admin, u_analyst, u_viewer, u_inactive, u_nocompany, u_manager];
  v_emails    text[] := array[
    lower(btrim(c_admin_email)), lower(btrim(c_analyst_email)), lower(btrim(c_viewer_email)),
    lower(btrim(c_inactive_email)), lower(btrim(c_nocompany_email)), lower(btrim(c_manager_email))];

begin
  -- ===== CHECKS: every check runs before any write. Messages never contain a value. =========
  if exists (select 1 from unnest(v_emails) as x(email)
             where x.email is null or x.email like '%.invalid' or x.email like 'replace-%') then
    raise exception 'D2 seed refused: replace all six placeholder e-mail addresses first';
  end if;
  if exists (select 1 from unnest(v_emails) as x(email)
             where x.email !~ '^[^\s@]+@[^\s@]+\.[^\s@]+$') then
    raise exception 'D2 seed refused: a test e-mail address is not a valid address';
  end if;
  if (select count(distinct x.email) from unnest(v_emails) as x(email)) <> 6 then
    raise exception 'D2 seed refused: the six test e-mail addresses must differ';
  end if;
  -- A database holding people other than invented demo rows (@example.com) and this seed's own
  -- ids is not a fresh test database. This is a second line of defence only: whether the live
  -- database fails it has not been checked, so step 1 above is still required.
  if exists (select 1 from public.users u
             where u.id <> all (v_people) and lower(u.email) not like '%@example.com') then
    raise exception 'D2 seed refused: this database holds people who are not demo or test rows';
  end if;
  -- Unique keys the inserts need: an address (unique on lower(email)), a position name. Held by
  -- any existing row, they refuse.
  if exists (select 1 from public.users u where lower(u.email) = any (v_emails)) then
    raise exception 'D2 seed refused: a test e-mail address is already used by a person';
  end if;
  if exists (select 1 from public.positions p
             where p.name in ('D2 測試分析員', 'D2 測試檢視員', 'D2 測試管理類人員')) then
    raise exception 'D2 seed refused: a test position name is already used by a position';
  end if;

  -- Fixed ids: any one that exists refuses, whatever the row holds. Equal content is not proof
  -- that this seed wrote it, and "unlikely to collide" is not a reason to write.
  if exists (select 1 from public.companies c where c.id = any (v_companies))
     or exists (select 1 from public.positions p where p.id = any (v_positions))
     or exists (select 1 from public.users u where u.id = any (v_people)) then
    raise exception 'D2 seed refused: a fixed test id already exists, the seed runs once on a fresh test backend only';
  end if;
  if exists (select 1 from public.user_roles r where r.user_id = any (v_people))
     or exists (select 1 from public.user_companies l where l.user_id = any (v_people)) then
    raise exception 'D2 seed refused: a role or company link exists for a fixed test person id';
  end if;
  -- ===== END OF CHECKS ======================================================================

  -- Plain inserts only: a row that appears meanwhile fails the whole block, nothing is
  -- overwritten.
  insert into public.companies (id, name, kind, active)
  select s.id, s.name, s.kind, s.active
    from (values
  (c_marker,   'D2 測試環境標記（非真實公司）', 'company', false),
  (c_clinic_a, 'D2 測試診所甲（虛構）',         'clinic',  true),
  (c_clinic_b, 'D2 測試診所乙（虛構）',         'clinic',  true),
  (c_company,  'D2 測試公司丙（虛構）',         'company', true)
         ) as s(id, name, kind, active);

  insert into public.positions (id, name, permissions)
  select s.id, s.name, s.permissions
    from (values
  (p_analyst, 'D2 測試分析員',     array['ai_analyze', 'log_view']),
  (p_viewer,  'D2 測試檢視員',     array['log_view']),
  (p_manager, 'D2 測試管理類人員', array['task_edit', 'task_delete', 'member_manage', 'ai_approve', 'log_view'])
         ) as s(id, name, permissions);

  -- The sign-in link column is not written: only a real sign-in links an account.
  insert into public.users (id, name, email, position_id, active)
  select s.id, s.name, s.email, s.position_id, s.active
    from (values
  (u_admin,     'D2 測試管理者',       v_emails[1], p_viewer,  true),
  (u_analyst,   'D2 測試分析員',       v_emails[2], p_analyst, true),
  (u_viewer,    'D2 測試檢視員',       v_emails[3], p_viewer,  true),
  (u_inactive,  'D2 測試停用人員',     v_emails[4], p_analyst, false),
  (u_nocompany, 'D2 測試無公司分析員', v_emails[5], p_analyst, true),
  (u_manager,   'D2 測試管理類人員',   v_emails[6], p_manager, true)
         ) as s(id, name, email, position_id, active);

  insert into public.user_roles (user_id, role)
  select s.user_id, s.role::public.app_role
    from (values
  (u_admin, 'admin'), (u_analyst, 'user'), (u_viewer, 'user'),
  (u_inactive, 'user'), (u_nocompany, 'user'), (u_manager, 'user')
         ) as s(user_id, role);

  -- No link for u_admin (an admin reads every company by rule) and none for u_nocompany (the
  -- case under test). The marker is linked only to people without ai_analyze, so it never
  -- enters the analysis scope of a non-admin account.
  insert into public.user_companies (user_id, company_id)
  select s.user_id, s.company_id
    from (values
  (u_analyst,  c_clinic_a), (u_analyst,  c_clinic_b),
  (u_viewer,   c_clinic_a), (u_viewer,   c_marker),
  (u_inactive, c_clinic_a),
  (u_manager,  c_clinic_a), (u_manager,  c_clinic_b), (u_manager, c_marker)
         ) as s(user_id, company_id);
end
$seed$;

-- D2-2-A test seed. For the isolated TEST backend only. Never run against the live project
-- (ref yhscqlflqsshieosknbq). Not run by anything in this repository.
--
-- Every row is invented. The only real values are the e-mail addresses of the test accounts the
-- tester owns, passed in at run time and stored nowhere in this repository.
--
-- Run with psql, after migrations 0000 to 0008, against the test project only:
--   psql "<test project connection string>" \
--     -v admin_email=... -v analyst_email=... -v viewer_email=... \
--     -v inactive_email=... -v nocompany_email=... \
--     -f docs/testing/d2-2-a-test-seed.sql
--
-- Safe to run again: fixed ids, every statement is an upsert, all in one transaction. A second run
-- updates names, e-mails, positions and company links, and leaves auth_user_id untouched.

\set ON_ERROR_STOP on

begin;

select set_config('d2.admin_email', lower(btrim(:'admin_email')), true);
select set_config('d2.analyst_email', lower(btrim(:'analyst_email')), true);
select set_config('d2.viewer_email', lower(btrim(:'viewer_email')), true);
select set_config('d2.inactive_email', lower(btrim(:'inactive_email')), true);
select set_config('d2.nocompany_email', lower(btrim(:'nocompany_email')), true);

-- Second line of defence. The first is checking the connection target before running this file.
do $$
declare
  v_emails text[] := array[
    current_setting('d2.admin_email'), current_setting('d2.analyst_email'),
    current_setting('d2.viewer_email'), current_setting('d2.inactive_email'),
    current_setting('d2.nocompany_email')];
  c_test_ids constant uuid[] := array[
    '00000000-0000-4000-8000-00000000d2b1', '00000000-0000-4000-8000-00000000d2b2',
    '00000000-0000-4000-8000-00000000d2b3', '00000000-0000-4000-8000-00000000d2b4',
    '00000000-0000-4000-8000-00000000d2b5']::uuid[];
begin
  if exists (select 1 from unnest(v_emails) e where e is null or e !~ '^[^\s@]+@[^\s@]+\.[^\s@]+$') then
    raise exception 'D2 seed refused: all five test e-mail addresses are required';
  end if;
  if (select count(distinct e) from unnest(v_emails) e) <> 5 then
    raise exception 'D2 seed refused: the five test e-mail addresses must differ';
  end if;
  -- A database holding people other than the migration's demo rows and this seed's own rows is not
  -- a fresh test database. The live database is expected to fail this check.
  if exists (select 1 from public.users u
             where u.id <> all (c_test_ids) and lower(u.email) not like '%@example.com') then
    raise exception 'D2 seed refused: this database holds people who are not demo or test rows';
  end if;
  if exists (select 1 from public.users u
             where u.id <> all (c_test_ids) and lower(u.email) = any (v_emails)) then
    raise exception 'D2 seed refused: a test e-mail address is already used by another person';
  end if;
end $$;

-- Marker row: a test run reads it to prove it reached the test database. The live database has no
-- such row.
insert into public.companies (id, name, kind, active) values
  ('00000000-0000-4000-8000-00000000d2c0', 'D2 測試環境標記（非真實公司）', 'company', false)
on conflict (id) do update set name = excluded.name, kind = excluded.kind, active = excluded.active;

insert into public.positions (id, name, permissions) values
  ('00000000-0000-4000-8000-00000000d2a1', 'D2 測試分析員', '{ai_analyze,log_view}'),
  ('00000000-0000-4000-8000-00000000d2a2', 'D2 測試檢視員', '{log_view}')
on conflict (id) do update set name = excluded.name, permissions = excluded.permissions;

insert into public.users (id, name, email, position_id, active) values
  ('00000000-0000-4000-8000-00000000d2b1', 'D2 測試管理者', current_setting('d2.admin_email'),
   '00000000-0000-4000-8000-00000000d2a2', true),
  ('00000000-0000-4000-8000-00000000d2b2', 'D2 測試分析員', current_setting('d2.analyst_email'),
   '00000000-0000-4000-8000-00000000d2a1', true),
  ('00000000-0000-4000-8000-00000000d2b3', 'D2 測試檢視員', current_setting('d2.viewer_email'),
   '00000000-0000-4000-8000-00000000d2a2', true),
  ('00000000-0000-4000-8000-00000000d2b4', 'D2 測試停用人員', current_setting('d2.inactive_email'),
   '00000000-0000-4000-8000-00000000d2a1', false),
  ('00000000-0000-4000-8000-00000000d2b5', 'D2 測試無公司分析員', current_setting('d2.nocompany_email'),
   '00000000-0000-4000-8000-00000000d2a1', true)
on conflict (id) do update
  set name = excluded.name, email = excluded.email, position_id = excluded.position_id,
      active = excluded.active;

insert into public.user_roles (user_id, role) values
  ('00000000-0000-4000-8000-00000000d2b1', 'admin'),
  ('00000000-0000-4000-8000-00000000d2b2', 'user'),
  ('00000000-0000-4000-8000-00000000d2b3', 'user'),
  ('00000000-0000-4000-8000-00000000d2b4', 'user'),
  ('00000000-0000-4000-8000-00000000d2b5', 'user')
on conflict (user_id, role) do nothing;

-- Company links use the demo companies migration 0000 creates. The analyst covers two clinics,
-- the viewer one, so cross-company cases have something to refuse.
delete from public.user_companies
  where user_id in ('00000000-0000-4000-8000-00000000d2b2', '00000000-0000-4000-8000-00000000d2b3',
                    '00000000-0000-4000-8000-00000000d2b4', '00000000-0000-4000-8000-00000000d2b5');
insert into public.user_companies (user_id, company_id) values
  ('00000000-0000-4000-8000-00000000d2b2', '00000000-0000-4000-8000-0000000000c1'),
  ('00000000-0000-4000-8000-00000000d2b2', '00000000-0000-4000-8000-0000000000c2'),
  ('00000000-0000-4000-8000-00000000d2b3', '00000000-0000-4000-8000-0000000000c1'),
  ('00000000-0000-4000-8000-00000000d2b4', '00000000-0000-4000-8000-0000000000c1')
on conflict (user_id, company_id) do nothing;

commit;

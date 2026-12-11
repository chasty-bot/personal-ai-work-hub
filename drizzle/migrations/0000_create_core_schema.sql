create type public.app_role as enum ('admin', 'user');

create table public.companies (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  kind text not null check (kind in ('company', 'clinic')),
  active boolean not null default true,
  created_at timestamptz not null default now()
);

create table public.positions (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  permissions text[] not null default '{}'
    check (permissions <@ array['task_edit','task_delete','member_manage','ai_approve','log_view']::text[]),
  created_at timestamptz not null default now()
);

create table public.users (
  id uuid primary key default gen_random_uuid(),
  auth_user_id uuid unique,
  name text not null check (char_length(name) between 1 and 50),
  email text not null check (char_length(email) between 3 and 255),
  position_id uuid references public.positions(id) on delete restrict,
  active boolean not null default true,
  created_at timestamptz not null default now()
);
create unique index users_email_lower_idx on public.users (lower(email));
create index users_position_id_idx on public.users (position_id);

create table public.user_roles (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users(id) on delete cascade,
  role public.app_role not null,
  unique (user_id, role)
);

create table public.user_companies (
  user_id uuid not null references public.users(id) on delete cascade,
  company_id uuid not null references public.companies(id) on delete cascade,
  primary key (user_id, company_id)
);
create index user_companies_company_id_idx on public.user_companies (company_id);

create table public.tasks (
  id uuid primary key default gen_random_uuid(),
  title text not null check (char_length(title) between 1 and 100),
  category text not null,
  company_id uuid not null references public.companies(id) on delete restrict,
  assignee_id uuid references public.users(id) on delete set null,
  start_date date not null,
  due_date date not null,
  status text not null default 'pending' check (status in ('pending','in_progress','review','done','paused')),
  priority text not null default 'medium' check (priority in ('high','medium','low')),
  notes text not null default '' check (char_length(notes) <= 1000),
  created_by uuid references public.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (due_date >= start_date)
);
create index tasks_company_id_idx on public.tasks (company_id);
create index tasks_assignee_id_idx on public.tasks (assignee_id);
create index tasks_created_by_idx on public.tasks (created_by);

create table public.ai_suggestions (
  id uuid primary key default gen_random_uuid(),
  type text not null check (type in ('priority','reminder','reschedule','status')),
  title text not null,
  reason text not null default '',
  task_id uuid references public.tasks(id) on delete set null,
  company_id uuid not null references public.companies(id) on delete cascade,
  change jsonb,
  status text not null default 'pending' check (status in ('pending','approved','rejected')),
  decided_by uuid references public.users(id) on delete set null,
  decided_by_name text,
  decided_at timestamptz,
  created_at timestamptz not null default now()
);
create index ai_suggestions_company_id_idx on public.ai_suggestions (company_id, created_at desc);
create index ai_suggestions_task_id_idx on public.ai_suggestions (task_id);
create index ai_suggestions_decided_by_idx on public.ai_suggestions (decided_by);

create table public.approvals (
  id uuid primary key default gen_random_uuid(),
  suggestion_id uuid not null unique references public.ai_suggestions(id) on delete cascade,
  company_id uuid not null references public.companies(id) on delete cascade,
  decision text not null check (decision in ('approved','rejected')),
  decided_by uuid references public.users(id) on delete set null,
  decided_by_name text not null,
  result text not null,
  decided_at timestamptz not null default now()
);
create index approvals_company_id_idx on public.approvals (company_id, decided_at desc);
create index approvals_decided_by_idx on public.approvals (decided_by);

create table public.agent_logs (
  id uuid primary key default gen_random_uuid(),
  suggestion_id uuid references public.ai_suggestions(id) on delete set null,
  task_id uuid references public.tasks(id) on delete set null,
  company_id uuid not null references public.companies(id) on delete cascade,
  title text not null,
  action text not null check (action in ('proposed','approved','rejected')),
  actor_id uuid references public.users(id) on delete set null,
  actor_name text not null,
  result text not null,
  created_at timestamptz not null default now()
);
create index agent_logs_company_id_idx on public.agent_logs (company_id, created_at desc);
create index agent_logs_suggestion_id_idx on public.agent_logs (suggestion_id);
create index agent_logs_task_id_idx on public.agent_logs (task_id);
create index agent_logs_actor_id_idx on public.agent_logs (actor_id);

-- Grants: reads for signed-in users; direct writes only where a policy allows them.
grant select on public.companies, public.users, public.user_roles, public.user_companies,
  public.ai_suggestions, public.approvals, public.agent_logs to authenticated;
grant insert, update, delete on public.companies to authenticated;
grant select, insert, update, delete on public.positions, public.tasks to authenticated;
grant all on public.companies, public.positions, public.users, public.user_roles, public.user_companies,
  public.tasks, public.ai_suggestions, public.approvals, public.agent_logs to service_role;

alter table public.companies enable row level security;
alter table public.positions enable row level security;
alter table public.users enable row level security;
alter table public.user_roles enable row level security;
alter table public.user_companies enable row level security;
alter table public.tasks enable row level security;
alter table public.ai_suggestions enable row level security;
alter table public.approvals enable row level security;
alter table public.agent_logs enable row level security;

-- Access helpers. SECURITY DEFINER so policies can call them without recursing into RLS.
create function public.current_user_id() returns uuid
language sql stable security definer set search_path = public as $$
  select id from public.users where auth_user_id = auth.uid() and active
$$;

create function public.has_role(_user_id uuid, _role public.app_role) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.user_roles r join public.users u on u.id = r.user_id
    where u.auth_user_id = _user_id and u.active and r.role = _role
  )
$$;

create function public.has_permission(_key text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.users u left join public.positions p on p.id = u.position_id
    where u.auth_user_id = auth.uid() and u.active
      and (public.has_role(auth.uid(), 'admin') or _key = any (coalesce(p.permissions, '{}')))
  )
$$;

create function public.user_company_ids() returns setof uuid
language sql stable security definer set search_path = public as $$
  select c.id from public.companies c where public.has_role(auth.uid(), 'admin')
  union
  select uc.company_id from public.user_companies uc join public.users u on u.id = uc.user_id
  where u.auth_user_id = auth.uid() and u.active
$$;

create function public.visible_user_ids() returns setof uuid
language sql stable security definer set search_path = public as $$
  select u.id from public.users u
  where public.current_user_id() is not null and (
    public.has_permission('member_manage')
    or u.auth_user_id = auth.uid()
    or exists (select 1 from public.user_roles r where r.user_id = u.id and r.role = 'admin')
    or exists (select 1 from public.user_companies uc where uc.user_id = u.id
               and uc.company_id in (select public.user_company_ids()))
  )
$$;

revoke execute on function public.current_user_id(), public.has_role(uuid, public.app_role),
  public.has_permission(text), public.user_company_ids(), public.visible_user_ids() from public, anon;
grant execute on function public.current_user_id(), public.has_role(uuid, public.app_role),
  public.has_permission(text), public.user_company_ids(), public.visible_user_ids() to authenticated, service_role;

-- Policies
create policy "Members read their companies" on public.companies for select to authenticated
  using (id in (select public.user_company_ids()));
create policy "Admins add companies" on public.companies for insert to authenticated
  with check ((select public.has_role((select auth.uid()), 'admin')));
create policy "Admins edit companies" on public.companies for update to authenticated
  using ((select public.has_role((select auth.uid()), 'admin')))
  with check ((select public.has_role((select auth.uid()), 'admin')));
create policy "Admins delete companies" on public.companies for delete to authenticated
  using ((select public.has_role((select auth.uid()), 'admin')));

create policy "Members read positions" on public.positions for select to authenticated
  using ((select public.current_user_id()) is not null);
create policy "Managers add positions" on public.positions for insert to authenticated
  with check ((select public.has_permission('member_manage')));
create policy "Managers edit positions" on public.positions for update to authenticated
  using ((select public.has_permission('member_manage')))
  with check ((select public.has_permission('member_manage')));
create policy "Managers delete positions" on public.positions for delete to authenticated
  using ((select public.has_permission('member_manage')));

create policy "Members read visible users" on public.users for select to authenticated
  using (id in (select public.visible_user_ids()));
create policy "Members read visible roles" on public.user_roles for select to authenticated
  using (user_id in (select public.visible_user_ids()));
create policy "Members read visible company links" on public.user_companies for select to authenticated
  using (user_id in (select public.visible_user_ids()));

create policy "Members read tasks of their companies" on public.tasks for select to authenticated
  using (company_id in (select public.user_company_ids()));
create policy "Editors add tasks in their companies" on public.tasks for insert to authenticated
  with check ((select public.has_permission('task_edit')) and company_id in (select public.user_company_ids()));
create policy "Editors edit tasks in their companies" on public.tasks for update to authenticated
  using ((select public.has_permission('task_edit')) and company_id in (select public.user_company_ids()))
  with check ((select public.has_permission('task_edit')) and company_id in (select public.user_company_ids()));
create policy "Deleters remove tasks in their companies" on public.tasks for delete to authenticated
  using ((select public.has_permission('task_delete')) and company_id in (select public.user_company_ids()));

create policy "Members read suggestions of their companies" on public.ai_suggestions for select to authenticated
  using (company_id in (select public.user_company_ids()));
create policy "Log viewers read approvals of their companies" on public.approvals for select to authenticated
  using ((select public.has_permission('log_view')) and company_id in (select public.user_company_ids()));
create policy "Log viewers read logs of their companies" on public.agent_logs for select to authenticated
  using ((select public.has_permission('log_view')) and company_id in (select public.user_company_ids()));

-- Task bookkeeping
create function public.tasks_before_write() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    new.created_by := coalesce(public.current_user_id(), new.created_by);
  else
    new.created_by := old.created_by;
    new.created_at := old.created_at;
  end if;
  new.updated_at := now();
  return new;
end $$;
create trigger tasks_before_write before insert or update on public.tasks
  for each row execute function public.tasks_before_write();

-- Members are written only through these checked functions.
create function public.save_member(
  p_id uuid, p_name text, p_email text, p_role public.app_role,
  p_position_id uuid, p_active boolean, p_company_ids uuid[]
) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_me uuid := public.current_user_id();
  v_admin boolean := public.has_role(auth.uid(), 'admin');
  v_id uuid := p_id;
  v_old_role public.app_role;
  v_name text := btrim(coalesce(p_name, ''));
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_companies uuid[] := coalesce(p_company_ids, '{}');
begin
  if v_me is null or not public.has_permission('member_manage') then
    raise exception '沒有管理人員的權限' using errcode = '42501';
  end if;
  if v_name = '' then raise exception '請輸入姓名'; end if;
  if v_email !~ '^[^\s@]+@[^\s@]+\.[^\s@]+$' then raise exception '請輸入有效的電子郵件'; end if;
  if exists (select 1 from public.users where lower(email) = v_email and id is distinct from p_id) then
    raise exception '這個電子郵件已經有人使用';
  end if;

  if p_id is null then
    if p_role = 'admin' and not v_admin then
      raise exception '只有管理者可以指定管理者身分' using errcode = '42501';
    end if;
    insert into public.users (name, email, position_id, active)
    values (v_name, v_email, p_position_id, coalesce(p_active, true)) returning id into v_id;
    insert into public.user_roles (user_id, role) values (v_id, p_role);
  else
    select coalesce((select 'admin'::public.app_role from public.user_roles
                     where user_id = p_id and role = 'admin'), 'user') into v_old_role;
    if not exists (select 1 from public.users where id = p_id) then
      raise exception '找不到這位人員';
    end if;
    if (v_old_role = 'admin' or p_role <> v_old_role) and not v_admin then
      raise exception '只有管理者可以變更身分或管理者帳號' using errcode = '42501';
    end if;
    if p_id = v_me and (not coalesce(p_active, true) or p_role <> v_old_role) then
      raise exception '不可停用自己的帳號或變更自己的身分';
    end if;
    update public.users set name = v_name, email = v_email, position_id = p_position_id,
      active = coalesce(p_active, true) where id = p_id;
    if p_role <> v_old_role then
      delete from public.user_roles where user_id = p_id;
      insert into public.user_roles (user_id, role) values (p_id, p_role);
    end if;
  end if;

  if v_admin then
    delete from public.user_companies where user_id = v_id and company_id <> all (v_companies);
    insert into public.user_companies (user_id, company_id)
      select v_id, c.id from public.companies c where c.id = any (v_companies)
      on conflict do nothing;
  else
    -- A non-admin manager can only grant or remove companies they can access themselves.
    delete from public.user_companies where user_id = v_id
      and company_id in (select public.user_company_ids()) and company_id <> all (v_companies);
    insert into public.user_companies (user_id, company_id)
      select v_id, c from public.user_company_ids() c where c = any (v_companies)
      on conflict do nothing;
  end if;

  if not exists (select 1 from public.user_roles r join public.users u on u.id = r.user_id
                 where r.role = 'admin' and u.active) then
    raise exception '系統至少需要一位啟用中的管理者';
  end if;
  return v_id;
end $$;

create function public.delete_member(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_me uuid := public.current_user_id();
begin
  if v_me is null or not public.has_permission('member_manage') then
    raise exception '沒有管理人員的權限' using errcode = '42501';
  end if;
  if p_id = v_me then raise exception '不可刪除自己的帳號'; end if;
  if exists (select 1 from public.user_roles where user_id = p_id and role = 'admin')
     and not public.has_role(auth.uid(), 'admin') then
    raise exception '只有管理者可以刪除管理者帳號' using errcode = '42501';
  end if;
  delete from public.users where id = p_id;
  if not exists (select 1 from public.user_roles r join public.users u on u.id = r.user_id
                 where r.role = 'admin' and u.active) then
    raise exception '系統至少需要一位啟用中的管理者';
  end if;
end $$;

-- Approve or reject one AI suggestion: one transaction, re-validated, never executed twice.
create function public.decide_suggestion(p_id uuid, p_approve boolean) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_me public.users%rowtype;
  s public.ai_suggestions%rowtype;
  t public.tasks%rowtype;
  v_result text;
  v_applied boolean := false;
  v_parts text[] := '{}';
  v_priority text;
  v_status text;
  v_due date;
begin
  select * into v_me from public.users where auth_user_id = auth.uid() and active;
  if not found or not public.has_permission('ai_approve') then
    raise exception '沒有核准 AI 建議的權限' using errcode = '42501';
  end if;

  select * into s from public.ai_suggestions where id = p_id for update;
  if not found or s.company_id not in (select public.user_company_ids()) then
    raise exception '找不到這筆建議';
  end if;
  if s.status <> 'pending' then
    raise exception '這筆建議已經處理過，不會重複執行';
  end if;

  if not p_approve then
    v_result := '已拒絕，未執行任何變更';
  elsif s.change is null or s.change = '{}'::jsonb then
    v_result := '已核准；尚未串接自動執行，請手動處理';
  else
    select * into t from public.tasks where id = s.task_id for update;
    if not found then
      v_result := '已核准；任務已不存在，未套用變更';
    elsif t.company_id <> s.company_id then
      v_result := '已核准；任務已不屬於原公司，未套用變更';
    elsif t.status = 'done' and not (s.change ? 'status') then
      v_result := '已核准；任務已完成，未套用變更';
    else
      v_priority := coalesce(s.change ->> 'priority', t.priority);
      v_status := coalesce(s.change ->> 'status', t.status);
      v_due := coalesce((s.change ->> 'dueDate')::date, t.due_date);
      if v_due < t.start_date then
        v_result := '已核准；新的截止日期早於開始日期，未套用變更';
      else
        if v_priority <> t.priority then
          v_parts := v_parts || ('優先程度改為「' ||
            case v_priority when 'high' then '高' when 'medium' then '中' else '低' end || '」');
        end if;
        if v_status <> t.status then
          v_parts := v_parts || ('狀態改為「' ||
            case v_status when 'pending' then '待處理' when 'in_progress' then '進行中'
              when 'review' then '待確認' when 'done' then '已完成' else '暫停' end || '」');
        end if;
        if v_due <> t.due_date then
          v_parts := v_parts || ('截止日期改為 ' || to_char(v_due, 'YYYY/MM/DD'));
        end if;
        if cardinality(v_parts) = 0 then
          v_result := '已核准；任務已是建議的內容，未重複變更';
        else
          update public.tasks set priority = v_priority, status = v_status, due_date = v_due where id = t.id;
          v_applied := true;
          v_result := '已套用：' || array_to_string(v_parts, '、');
        end if;
      end if;
    end if;
  end if;

  update public.ai_suggestions
    set status = case when p_approve then 'approved' else 'rejected' end,
        decided_by = v_me.id, decided_by_name = v_me.name, decided_at = now()
    where id = s.id;
  insert into public.approvals (suggestion_id, company_id, decision, decided_by, decided_by_name, result)
    values (s.id, s.company_id, case when p_approve then 'approved' else 'rejected' end, v_me.id, v_me.name, v_result);
  insert into public.agent_logs (suggestion_id, task_id, company_id, title, action, actor_id, actor_name, result)
    values (s.id, s.task_id, s.company_id, s.title,
            case when p_approve then 'approved' else 'rejected' end, v_me.id, v_me.name, v_result);

  return jsonb_build_object('result', v_result, 'applied', v_applied);
end $$;

-- Links a pre-authorised person (matched by sign-in email) to their account, once. Server only.
create function public.link_user_account(_auth_user_id uuid, _email text) returns void
language sql security definer set search_path = public as $$
  update public.users set auth_user_id = _auth_user_id
  where auth_user_id is null and lower(email) = lower(btrim(_email))
    and not exists (select 1 from public.users where auth_user_id = _auth_user_id)
$$;

revoke execute on function public.save_member(uuid, text, text, public.app_role, uuid, boolean, uuid[]),
  public.delete_member(uuid), public.decide_suggestion(uuid, boolean),
  public.link_user_account(uuid, text), public.tasks_before_write() from public, anon;
grant execute on function public.save_member(uuid, text, text, public.app_role, uuid, boolean, uuid[]),
  public.delete_member(uuid), public.decide_suggestion(uuid, boolean) to authenticated, service_role;
grant execute on function public.link_user_account(uuid, text) to service_role;

-- Demo data (invented names), dated relative to the day this runs.
insert into public.companies (id, name, kind) values
  ('00000000-0000-4000-8000-0000000000c1', '康澄診所', 'clinic'),
  ('00000000-0000-4000-8000-0000000000c2', '沐晨牙醫診所', 'clinic'),
  ('00000000-0000-4000-8000-0000000000c3', '禾昕健康管理顧問', 'company'),
  ('00000000-0000-4000-8000-0000000000c4', '瑞恆生技股份有限公司', 'company'),
  ('00000000-0000-4000-8000-0000000000c5', '柏安醫療器材有限公司', 'company');

insert into public.positions (id, name, permissions) values
  ('00000000-0000-4000-8000-0000000000a1', '行政主管', '{task_edit,task_delete,member_manage,ai_approve,log_view}'),
  ('00000000-0000-4000-8000-0000000000a2', '行政專員', '{task_edit,log_view}'),
  ('00000000-0000-4000-8000-0000000000a3', '診所行政', '{task_edit}'),
  ('00000000-0000-4000-8000-0000000000a4', '財務專員', '{task_edit,log_view}'),
  ('00000000-0000-4000-8000-0000000000a5', '檢視人員', '{}');

insert into public.users (id, name, email, position_id) values
  ('00000000-0000-4000-8000-0000000000b1', '林雅婷', 'yating@example.com', '00000000-0000-4000-8000-0000000000a1'),
  ('00000000-0000-4000-8000-0000000000b2', '陳冠宇', 'guanyu@example.com', '00000000-0000-4000-8000-0000000000a2'),
  ('00000000-0000-4000-8000-0000000000b3', '張淑芬', 'shufen@example.com', '00000000-0000-4000-8000-0000000000a3'),
  ('00000000-0000-4000-8000-0000000000b4', '黃志豪', 'zhihao@example.com', '00000000-0000-4000-8000-0000000000a4'),
  ('00000000-0000-4000-8000-0000000000b5', '吳佩珊', 'peishan@example.com', '00000000-0000-4000-8000-0000000000a5');

insert into public.user_roles (user_id, role) values
  ('00000000-0000-4000-8000-0000000000b1', 'admin'),
  ('00000000-0000-4000-8000-0000000000b2', 'user'),
  ('00000000-0000-4000-8000-0000000000b3', 'user'),
  ('00000000-0000-4000-8000-0000000000b4', 'user'),
  ('00000000-0000-4000-8000-0000000000b5', 'user');

insert into public.user_companies (user_id, company_id) values
  ('00000000-0000-4000-8000-0000000000b2', '00000000-0000-4000-8000-0000000000c1'),
  ('00000000-0000-4000-8000-0000000000b2', '00000000-0000-4000-8000-0000000000c2'),
  ('00000000-0000-4000-8000-0000000000b2', '00000000-0000-4000-8000-0000000000c4'),
  ('00000000-0000-4000-8000-0000000000b2', '00000000-0000-4000-8000-0000000000c5'),
  ('00000000-0000-4000-8000-0000000000b3', '00000000-0000-4000-8000-0000000000c1'),
  ('00000000-0000-4000-8000-0000000000b3', '00000000-0000-4000-8000-0000000000c2'),
  ('00000000-0000-4000-8000-0000000000b4', '00000000-0000-4000-8000-0000000000c3'),
  ('00000000-0000-4000-8000-0000000000b4', '00000000-0000-4000-8000-0000000000c4'),
  ('00000000-0000-4000-8000-0000000000b4', '00000000-0000-4000-8000-0000000000c5'),
  ('00000000-0000-4000-8000-0000000000b5', '00000000-0000-4000-8000-0000000000c4');

insert into public.tasks (id, title, category, company_id, assignee_id, start_date, due_date, status, priority, notes) values
  ('00000000-0000-4000-8000-000000000101', '健保申報資料核對', '醫務行政', '00000000-0000-4000-8000-0000000000c1', '00000000-0000-4000-8000-0000000000b3', current_date - 2, current_date, 'in_progress', 'high', '核對本月門診申報件數與金額。'),
  ('00000000-0000-4000-8000-000000000102', '新進護理師報到手續', '人事', '00000000-0000-4000-8000-0000000000c1', '00000000-0000-4000-8000-0000000000b2', current_date, current_date + 2, 'pending', 'medium', '準備勞健保加保與到職文件。'),
  ('00000000-0000-4000-8000-000000000103', '牙材月結採購單確認', '採購', '00000000-0000-4000-8000-0000000000c2', '00000000-0000-4000-8000-0000000000b3', current_date - 5, current_date - 1, 'review', 'high', '廠商報價已回覆，待主管確認。'),
  ('00000000-0000-4000-8000-000000000104', '十一月薪資計算', '財務', '00000000-0000-4000-8000-0000000000c4', '00000000-0000-4000-8000-0000000000b4', current_date - 6, current_date - 3, 'in_progress', 'high', '含加班費與年終預估。'),
  ('00000000-0000-4000-8000-000000000105', '診所消防安全設備檢修申報', '法規與評鑑', '00000000-0000-4000-8000-0000000000c2', '00000000-0000-4000-8000-0000000000b2', current_date - 10, current_date + 5, 'in_progress', 'medium', ''),
  ('00000000-0000-4000-8000-000000000106', '年度健檢合約續約', '行政庶務', '00000000-0000-4000-8000-0000000000c3', '00000000-0000-4000-8000-0000000000b1', current_date, current_date + 7, 'pending', 'medium', '與三家企業客戶確認續約條件。'),
  ('00000000-0000-4000-8000-000000000107', '辦公室租約到期提醒', '行政庶務', '00000000-0000-4000-8000-0000000000c5', '00000000-0000-4000-8000-0000000000b2', current_date - 1, current_date + 14, 'pending', 'low', ''),
  ('00000000-0000-4000-8000-000000000108', '營業稅申報', '財務', '00000000-0000-4000-8000-0000000000c3', '00000000-0000-4000-8000-0000000000b4', current_date - 12, current_date - 4, 'done', 'high', '已完成申報並存檔。'),
  ('00000000-0000-4000-8000-000000000109', '掛號系統帳號權限盤點', '資訊', '00000000-0000-4000-8000-0000000000c1', '00000000-0000-4000-8000-0000000000b2', current_date - 3, current_date, 'pending', 'medium', '離職人員帳號需停用。'),
  ('00000000-0000-4000-8000-000000000110', '員工教育訓練時數統計', '人事', '00000000-0000-4000-8000-0000000000c4', '00000000-0000-4000-8000-0000000000b5', current_date - 8, current_date - 2, 'done', 'low', ''),
  ('00000000-0000-4000-8000-000000000111', '醫療廢棄物清運合約比價', '採購', '00000000-0000-4000-8000-0000000000c1', '00000000-0000-4000-8000-0000000000b3', current_date - 7, current_date + 3, 'paused', 'low', '等待第三家廠商報價。'),
  ('00000000-0000-4000-8000-000000000112', '診所評鑑文件整理', '法規與評鑑', '00000000-0000-4000-8000-0000000000c2', '00000000-0000-4000-8000-0000000000b1', current_date - 14, current_date + 10, 'in_progress', 'high', '感染管制章節尚缺佐證資料。'),
  ('00000000-0000-4000-8000-000000000113', '供應商請款單核銷', '財務', '00000000-0000-4000-8000-0000000000c5', '00000000-0000-4000-8000-0000000000b4', current_date - 4, current_date - 1, 'pending', 'medium', ''),
  ('00000000-0000-4000-8000-000000000114', '尾牙場地預訂', '行政庶務', '00000000-0000-4000-8000-0000000000c4', '00000000-0000-4000-8000-0000000000b2', current_date - 9, current_date - 5, 'done', 'medium', '已付訂金。');

insert into public.ai_suggestions (id, type, title, reason, task_id, company_id, change, status, decided_by, decided_by_name, decided_at, created_at) values
  ('00000000-0000-4000-8000-000000000201', 'priority', '將「供應商請款單核銷」的優先程度調為高', '此任務已逾期 1 天且尚未開始，延遲可能影響供應商付款時程。', '00000000-0000-4000-8000-000000000113', '00000000-0000-4000-8000-0000000000c5', '{"priority":"high"}', 'pending', null, null, null, (current_date + time '08:00') at time zone 'Asia/Taipei'),
  ('00000000-0000-4000-8000-000000000202', 'reminder', '提醒黃志豪「十一月薪資計算」已逾期', '任務已逾期 3 天，仍在進行中，建議通知負責人回報進度。', '00000000-0000-4000-8000-000000000104', '00000000-0000-4000-8000-0000000000c4', null, 'pending', null, null, null, (current_date + time '08:00') at time zone 'Asia/Taipei'),
  ('00000000-0000-4000-8000-000000000203', 'status', '將「牙材月結採購單確認」標記為已完成', '任務已在待確認狀態超過 1 天，廠商報價已回覆。', '00000000-0000-4000-8000-000000000103', '00000000-0000-4000-8000-0000000000c2', '{"status":"done"}', 'pending', null, null, null, (current_date + time '08:00') at time zone 'Asia/Taipei'),
  ('00000000-0000-4000-8000-000000000204', 'reschedule', '將「醫療廢棄物清運合約比價」的截止日期延後一週', '任務目前暫停中，等待廠商報價，原期限已不切實際。', '00000000-0000-4000-8000-000000000111', '00000000-0000-4000-8000-0000000000c1', jsonb_build_object('dueDate', to_char(current_date + 10, 'YYYY-MM-DD')), 'pending', null, null, null, (current_date - 1 + time '09:00') at time zone 'Asia/Taipei'),
  ('00000000-0000-4000-8000-000000000205', 'priority', '將「診所評鑑文件整理」的優先程度調為高', '評鑑日期接近，且仍有章節缺少佐證資料。', '00000000-0000-4000-8000-000000000112', '00000000-0000-4000-8000-0000000000c2', '{"priority":"high"}', 'approved', '00000000-0000-4000-8000-0000000000b1', '林雅婷', (current_date - 2 + time '10:00') at time zone 'Asia/Taipei', (current_date - 2 + time '09:00') at time zone 'Asia/Taipei'),
  ('00000000-0000-4000-8000-000000000206', 'reschedule', '將「營業稅申報」的截止日期延後三天', '負責人同時有多項高優先任務。', '00000000-0000-4000-8000-000000000108', '00000000-0000-4000-8000-0000000000c3', null, 'rejected', '00000000-0000-4000-8000-0000000000b1', '林雅婷', (current_date - 6 + time '11:00') at time zone 'Asia/Taipei', (current_date - 6 + time '09:00') at time zone 'Asia/Taipei');

insert into public.approvals (suggestion_id, company_id, decision, decided_by, decided_by_name, result, decided_at) values
  ('00000000-0000-4000-8000-000000000205', '00000000-0000-4000-8000-0000000000c2', 'approved', '00000000-0000-4000-8000-0000000000b1', '林雅婷', '已套用：優先程度改為「高」', (current_date - 2 + time '10:00') at time zone 'Asia/Taipei'),
  ('00000000-0000-4000-8000-000000000206', '00000000-0000-4000-8000-0000000000c3', 'rejected', '00000000-0000-4000-8000-0000000000b1', '林雅婷', '已拒絕，未執行任何變更', (current_date - 6 + time '11:00') at time zone 'Asia/Taipei');

insert into public.agent_logs (suggestion_id, task_id, company_id, title, action, actor_id, actor_name, result, created_at) values
  ('00000000-0000-4000-8000-000000000206', '00000000-0000-4000-8000-000000000108', '00000000-0000-4000-8000-0000000000c3', '將「營業稅申報」的截止日期延後三天', 'proposed', null, 'AI 助理', '等待管理者核准', (current_date - 6 + time '09:00') at time zone 'Asia/Taipei'),
  ('00000000-0000-4000-8000-000000000206', '00000000-0000-4000-8000-000000000108', '00000000-0000-4000-8000-0000000000c3', '將「營業稅申報」的截止日期延後三天', 'rejected', '00000000-0000-4000-8000-0000000000b1', '林雅婷', '已拒絕，未執行任何變更', (current_date - 6 + time '11:00') at time zone 'Asia/Taipei'),
  ('00000000-0000-4000-8000-000000000205', '00000000-0000-4000-8000-000000000112', '00000000-0000-4000-8000-0000000000c2', '將「診所評鑑文件整理」的優先程度調為高', 'proposed', null, 'AI 助理', '等待管理者核准', (current_date - 2 + time '09:00') at time zone 'Asia/Taipei'),
  ('00000000-0000-4000-8000-000000000205', '00000000-0000-4000-8000-000000000112', '00000000-0000-4000-8000-0000000000c2', '將「診所評鑑文件整理」的優先程度調為高', 'approved', '00000000-0000-4000-8000-0000000000b1', '林雅婷', '已套用：優先程度改為「高」', (current_date - 2 + time '10:00') at time zone 'Asia/Taipei'),
  ('00000000-0000-4000-8000-000000000204', '00000000-0000-4000-8000-000000000111', '00000000-0000-4000-8000-0000000000c1', '將「醫療廢棄物清運合約比價」的截止日期延後一週', 'proposed', null, 'AI 助理', '等待管理者核准', (current_date - 1 + time '09:00') at time zone 'Asia/Taipei'),
  ('00000000-0000-4000-8000-000000000201', '00000000-0000-4000-8000-000000000113', '00000000-0000-4000-8000-0000000000c5', '將「供應商請款單核銷」的優先程度調為高', 'proposed', null, 'AI 助理', '等待管理者核准', (current_date + time '08:00') at time zone 'Asia/Taipei'),
  ('00000000-0000-4000-8000-000000000202', '00000000-0000-4000-8000-000000000104', '00000000-0000-4000-8000-0000000000c4', '提醒黃志豪「十一月薪資計算」已逾期', 'proposed', null, 'AI 助理', '等待管理者核准', (current_date + time '08:00') at time zone 'Asia/Taipei'),
  ('00000000-0000-4000-8000-000000000203', '00000000-0000-4000-8000-000000000103', '00000000-0000-4000-8000-0000000000c2', '將「牙材月結採購單確認」標記為已完成', 'proposed', null, 'AI 助理', '等待管理者核准', (current_date + time '08:00') at time zone 'Asia/Taipei');
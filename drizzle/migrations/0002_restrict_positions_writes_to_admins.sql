-- Only admins may create, change or remove positions; a position's permission list widens access for everyone holding it.
drop policy if exists "Managers add positions" on public.positions;
drop policy if exists "Managers edit positions" on public.positions;
drop policy if exists "Managers delete positions" on public.positions;
drop policy if exists "Admins add positions" on public.positions;
drop policy if exists "Admins edit positions" on public.positions;
drop policy if exists "Admins delete positions" on public.positions;

create policy "Admins add positions" on public.positions for insert to authenticated
  with check ((select public.has_role((select auth.uid()), 'admin')));

create policy "Admins edit positions" on public.positions for update to authenticated
  using ((select public.has_role((select auth.uid()), 'admin')))
  with check ((select public.has_role((select auth.uid()), 'admin')));

create policy "Admins delete positions" on public.positions for delete to authenticated
  using ((select public.has_role((select auth.uid()), 'admin')));
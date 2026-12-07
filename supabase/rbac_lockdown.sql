-- ============================================================================
-- RBAC lockdown — hide employee personal data from non-managers
-- Project: klbbhjlkggvmqrzenrsc  (shared by PeopleTrack + Harvest)
--
-- !!  RUN THIS ONLY AT THE SAME TIME as deploying the new PeopleTrack + Harvest
--     builds. The Employees and Wages screens read hidden columns through the
--     new functions created here; if you run this SQL before the new builds
--     are live, those screens break until they are.
--
-- Safe to run again (idempotent). Does NOT touch the employee PIN login
-- functions (pt_emp_*) or Harvest's anonymous tablet views.
-- ============================================================================

-- 1. New SECURITY DEFINER helpers --------------------------------------------

-- Caller's role: 'manager' | 'supervisor' | NULL (no access).
create or replace function public.app_my_role()
  returns text
  language sql
  stable
  security definer
  set search_path to 'public'
as $$
  select case
    when public.is_manager() then 'manager'
    when exists (
      select 1 from public.employees e
      where e.account_type = 'supervisor'
        and coalesce(e.archived, false) = false
        and lower(e.email) = lower(auth.email())
    ) then 'supervisor'
    else null
  end;
$$;
revoke all on function public.app_my_role() from public;
grant execute on function public.app_my_role() to authenticated;

-- Full employee rows incl. hidden columns — managers only, otherwise no rows.
create or replace function public.app_employees_full()
  returns setof public.employees
  language sql
  stable
  security definer
  set search_path to 'public'
as $$
  select * from public.employees where public.is_manager();
$$;
revoke all on function public.app_employees_full() from public;
grant execute on function public.app_employees_full() to authenticated;

-- Onboarding progress (status only — never answers or signatures).
-- Visible to managers and the supervisor.
create or replace function public.app_onboarding_status()
  returns table (
    employee_id  text,
    document_id  text,
    status       text,
    submitted_at timestamptz,
    reviewed_at  timestamptz
  )
  language sql
  stable
  security definer
  set search_path to 'public'
as $$
  select s.employee_id, s.document_id, s.status, s.submitted_at, s.reviewed_at
  from public.onboarding_submissions s
  where public.app_my_role() in ('manager', 'supervisor');
$$;
revoke all on function public.app_onboarding_status() from public;
grant execute on function public.app_onboarding_status() to authenticated;

-- Manager-only employee save (PeopleTrack).
-- supabase-js .upsert() = INSERT ... ON CONFLICT DO UPDATE, which is refused
-- under column-level SELECT grants, so managers save through this SECURITY
-- DEFINER function instead. Supervisors and everyone else are rejected.
create or replace function public.app_save_employee(p jsonb)
  returns void
  language plpgsql
  security definer
  set search_path to 'public'
as $$
begin
  if not public.is_manager() then
    raise exception 'not authorised';
  end if;
  insert into public.employees (
    id, name, role, pin, username, account_type, archived, employment_type,
    phone, start_date, end_date, pick_history, doc_checks, notes,
    private_notes, track_pick_rate
  ) values (
    p->>'id', p->>'name', p->>'role', p->>'pin', p->>'username',
    coalesce(p->>'account_type', 'employee'),
    coalesce((p->>'archived')::boolean, false),
    coalesce(p->>'employment_type', 'permanent'),
    p->>'phone', p->>'start_date', nullif(p->>'end_date', ''),
    coalesce(p->'pick_history', '[]'::jsonb),
    coalesce(p->'doc_checks', '{}'::jsonb),
    p->>'notes', p->>'private_notes',
    coalesce((p->>'track_pick_rate')::boolean, true)
  )
  on conflict (id) do update set
    name            = excluded.name,
    role            = excluded.role,
    pin             = excluded.pin,
    username        = excluded.username,
    account_type    = excluded.account_type,
    archived        = excluded.archived,
    employment_type = excluded.employment_type,
    phone           = excluded.phone,
    start_date      = excluded.start_date,
    end_date        = excluded.end_date,
    pick_history    = excluded.pick_history,
    doc_checks      = excluded.doc_checks,
    notes           = excluded.notes,
    private_notes   = excluded.private_notes,
    track_pick_rate = excluded.track_pick_rate;
end;
$$;
revoke all on function public.app_save_employee(jsonb) from public;
grant execute on function public.app_save_employee(jsonb) to authenticated;

-- 2. Lock down the employees table -------------------------------------------

-- Remove blanket SELECT (table-level and every column) from the two public
-- roles. INSERT / UPDATE / DELETE grants are left intact so manager saves,
-- role/driver toggles, pick-history posts and RTW uploads keep working.
revoke select on public.employees from anon;
revoke select on public.employees from authenticated;

-- Signed-in users may read SAFE columns only (24). No pay, PII or RTW columns.
grant select (
  id, name, role, username, account_type, archived, is_driver,
  employment_type_id, employment_type, start_date, end_date,
  employment_start_date, employment_end_date, pick_history, doc_checks,
  notes, track_pick_rate, pick_start_week, onboarding_status,
  onboarding_required, company_id, pay_period, set_start_time, set_end_time
) on public.employees to authenticated;

-- Row policy: managers see everyone; the non-archived supervisor sees everyone;
-- any other signed-in account sees nothing. (Replaces the old "USING (true)".)
drop policy if exists emp_read_logged_in on public.employees;
create policy emp_read_logged_in on public.employees
  for select to authenticated
  using ( public.app_my_role() in ('manager', 'supervisor') );

-- 3. Stop anon from executing the backup / new-user helpers ------------------
-- The weekly-backup cron runs as postgres and oo_handle_new_user is an auth
-- trigger (runs as its owner), so neither relies on the anon EXECUTE grant.
revoke execute on function public.hv_run_weekly_backup() from anon;
revoke execute on function public.oo_handle_new_user() from anon;

-- 4. Storage (rtw-docs) ------------------------------------------------------
-- Manager-only policies rtw_docs_mgr_{select,insert,update,delete} already
-- exist on storage.objects, and no rtw_docs_anon_* policies exist, so no
-- storage change is required. (Left here as a note; nothing to run.)

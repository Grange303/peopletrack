-- Lets supervisors (and managers) approve practical training sign-offs
-- (onboarding documents of kind 'checklist') without giving supervisors
-- access to workers' answers, signatures or any other submission.
-- Run once in the Supabase SQL editor.
create or replace function public.app_signoff_onboarding(p_employee_id text, p_document_id text, p_notes text)
returns text
language plpgsql
security definer
set search_path to 'public'
as $$
declare v_role text := public.app_my_role(); v_kind text; v_id text; v_by text;
begin
  if v_role is null or v_role not in ('manager','supervisor') then
    raise exception 'not allowed';
  end if;
  select kind into v_kind from onboarding_documents where id = p_document_id;
  if v_kind is distinct from 'checklist' then
    raise exception 'only practical sign-off checklists can be approved here';
  end if;
  v_by := coalesce(auth.jwt() ->> 'email', v_role);
  update onboarding_submissions
     set status = 'approved', reviewed_at = now(), reviewed_by = v_by,
         manager_notes = nullif(p_notes, ''), updated_at = now()
   where employee_id = p_employee_id and document_id = p_document_id
     and status in ('submitted','flagged')
  returning id into v_id;
  return v_id;
end;
$$;
revoke all on function public.app_signoff_onboarding(text, text, text) from public, anon;
grant execute on function public.app_signoff_onboarding(text, text, text) to authenticated;

-- Additive hierarchy and Nagarsevak support.
-- Development only. Preserves existing staff, hierarchy, complaints and administrator records.

begin;

alter table public.staff_profiles
  drop constraint if exists staff_profiles_role_check;

alter table public.staff_profiles
  add constraint staff_profiles_role_check
  check (role in (
    'staff', 'supervisor', 'administrator', 'department_head',
    'supervising_officer', 'junior_section_officer', 'assigned_staff',
    'nagarsevak'
  ));

alter table public.staff_profiles
  drop constraint if exists staff_profiles_department_scope_check;

alter table public.staff_profiles
  add constraint staff_profiles_department_scope_check
  check (
    (is_main_system_admin and role = 'administrator' and department_id is null)
    or (role = 'nagarsevak' and department_id is null)
    or (not is_main_system_admin and role <> 'nagarsevak' and department_id is not null)
  );

create or replace function public.staff_authorized_for_complaint(
  target_department uuid,
  target_ward uuid
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.is_authorized_administrator()
    or exists (
      select 1
      from public.staff_profiles sp
      join public.staff_ward_assignments swa on swa.staff_user_id = sp.user_id
      join public.wards w on w.id = swa.ward_id and w.is_active
      where sp.user_id = auth.uid()
        and sp.role = 'nagarsevak'
        and sp.active
        and sp.approved
        and not sp.force_password_change
        and swa.ward_id = target_ward
    )
    or public.staff_has_complaint_permission(target_department, target_ward, 'complaints.read');
$$;

revoke all on function public.staff_authorized_for_complaint(uuid, uuid) from public, anon;
grant execute on function public.staff_authorized_for_complaint(uuid, uuid) to authenticated;

create or replace function public.submit_citizen_complaint(
  p_citizen_id uuid,
  p_category_id uuid,
  p_subcategory_id uuid,
  p_title text,
  p_description text,
  p_ward_id uuid,
  p_latitude numeric,
  p_longitude numeric,
  p_formatted_address text default null,
  p_location_source text default null,
  p_location_accuracy_meters numeric default null,
  p_location_verified boolean default false,
  p_image_gps_status text default 'not_processed',
  p_priority smallint default 3
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_complaint_id uuid := public.gen_random_uuid();
  v_reference text;
  v_department_id uuid;
  v_rule_id uuid;
  v_sequence bigint;
  v_year integer := extract(year from pg_catalog.now() at time zone 'UTC');
  v_status text := 'pending_review';
  v_officer_id uuid;
  v_now timestamptz := pg_catalog.now();
begin
  perform pg_advisory_xact_lock(hashtext('apla_complaint_reference'));
  if auth.uid() is null or auth.uid() <> p_citizen_id then
    raise exception using errcode = '42501', message = 'Verified citizen identity required';
  end if;
  if p_category_id is null or p_subcategory_id is null
     or not exists (
       select 1 from public.complaint_subcategories s
       join public.complaint_categories c on c.id = s.category_id
       where s.id = p_subcategory_id and s.category_id = p_category_id and s.is_active and c.is_active
     ) then
    raise exception using errcode = '22023', message = 'Valid active category and subcategory required';
  end if;
  if p_title is null or char_length(btrim(p_title)) not between 5 and 160
     or p_description is null or char_length(btrim(p_description)) not between 10 and 5000
     or p_location_verified is distinct from true
     or p_latitude is null or p_longitude is null
     or p_latitude not between -90 and 90 or p_longitude not between -180 and 180
     or p_location_source not in ('image_exif', 'device_gps', 'manual_pin') then
    raise exception using errcode = '22023', message = 'Invalid complaint submission';
  end if;
  if not exists (select 1 from public.wards w where w.id = p_ward_id and w.is_active) then
    raise exception using errcode = '22023', message = 'Valid active ward required';
  end if;

  select count(*) + 1 into v_sequence
  from public.complaints
  where created_at >= make_timestamptz(v_year, 1, 1, 0, 0, 0, 'UTC');
  v_reference := 'AJ-' || v_year || '-' || lpad(v_sequence::text, 5, '0');

  select r.department_id, r.id into v_department_id, v_rule_id
  from public.complaint_routing_rules r
  where r.is_active
    and r.category_id = p_category_id
    and (r.subcategory_id = p_subcategory_id or r.subcategory_id is null)
    and (r.ward_id = p_ward_id or r.ward_id is null)
    and (r.priority = p_priority or r.priority is null)
  order by r.rule_order,
           (r.subcategory_id is not null) desc,
           (r.ward_id is not null) desc,
           (r.priority is not null) desc
  limit 1;

  if v_department_id is not null then
    select subordinate.user_id into v_officer_id
    from public.staff_profiles head
    join public.staff_hierarchy hierarchy
      on hierarchy.reports_to_user_id = head.user_id
     and hierarchy.department_id = v_department_id
    join public.staff_profiles subordinate
      on subordinate.user_id = hierarchy.staff_user_id
     and subordinate.department_id = v_department_id
    join public.staff_ward_assignments ward_assignment
      on ward_assignment.staff_user_id = subordinate.user_id
     and ward_assignment.ward_id = p_ward_id
    left join public.complaint_assignments active_assignment
      on active_assignment.staff_user_id = subordinate.user_id
     and active_assignment.unassigned_at is null
    where head.department_id = v_department_id
      and head.role = 'department_head'
      and head.active and head.approved and not head.force_password_change
      and subordinate.user_id <> head.user_id
      and subordinate.active and subordinate.approved and not subordinate.force_password_change
      and subordinate.role in ('supervising_officer', 'junior_section_officer', 'assigned_staff', 'supervisor', 'staff')
    group by subordinate.user_id
    order by count(active_assignment.id) asc, subordinate.updated_at asc nulls last, subordinate.user_id asc
    limit 1;

    if v_officer_id is not null then
      v_status := 'assigned';
    else
      v_status := 'pending_review';
    end if;
  end if;

  insert into public.complaints (
    id, citizen_id, department_id, ward_id, title, description,
    category, subcategory, reference_number, severity, priority,
    status, routing_status, latitude, longitude, formatted_address,
    location_source, location_accuracy_meters, location_verified,
    image_gps_extraction_status, submitted_at, sla_due_at,
    sla_status, escalation_status
  )
  select
    v_complaint_id, p_citizen_id, v_department_id, p_ward_id,
    btrim(p_title), btrim(p_description), c.name, s.name, v_reference,
    p_priority, p_priority, v_status,
    case when v_department_id is null or v_officer_id is null then 'pending_review' else 'routed' end,
    p_latitude, p_longitude, btrim(p_formatted_address), p_location_source,
    p_location_accuracy_meters, p_location_verified, p_image_gps_status,
    v_now, v_now + interval '7 days', 'active', 'none'
  from public.complaint_categories c
  join public.complaint_subcategories s on s.category_id = c.id
  where c.id = p_category_id and s.id = p_subcategory_id;

  insert into public.complaint_status_history (
    complaint_id, previous_status, new_status, changed_by, event_type, note
  ) values (v_complaint_id, null, v_status, p_citizen_id, 'status',
    case when v_officer_id is null then 'Complaint submitted and placed in pending routing review.' else 'Complaint submitted and assigned to an operational officer.' end);

  if v_officer_id is not null then
    insert into public.complaint_assignments (
      complaint_id, staff_user_id, assigned_by, assigned_at
    ) values (
      v_complaint_id, v_officer_id, p_citizen_id, v_now
    ) on conflict do nothing;

    insert into public.complaint_status_history (
      complaint_id, previous_status, new_status, changed_by, event_type,
      previous_assignee_id, new_assignee_id, details
    ) values (
      v_complaint_id, 'submitted', 'assigned', p_citizen_id, 'assignment',
      null, v_officer_id,
      jsonb_build_object('reason', 'workload-balanced immediate operational officer below department head', 'ward_id', p_ward_id)
    );

    insert into public.complaint_notifications (
      recipient_user_id, complaint_id, department_id, type, title, message
    ) values (
      v_officer_id, v_complaint_id, v_department_id, 'complaint_assigned',
      'Complaint assigned',
      'Complaint ' || v_reference || ' was assigned to you.'
    );
  else
    insert into public.complaint_notifications (
      recipient_user_id, complaint_id, department_id, type, title, message
    )
    select sp.user_id, v_complaint_id, v_department_id, 'pending_review',
           'Complaint pending routing',
           'Complaint ' || v_reference || ' has no eligible operational officer and requires routing review.'
    from public.staff_profiles sp
    where sp.is_main_system_admin and sp.active and sp.approved;
  end if;

  insert into public.complaint_routing_history (
    complaint_id, rule_id, department_id, status, reason, routed_by
  ) values (
    v_complaint_id, v_rule_id, v_department_id,
    case when v_department_id is null or v_officer_id is null then 'pending_review' else 'routed' end,
    case
      when v_department_id is null then 'No routing rule matched.'
      when v_officer_id is null then 'Department has no eligible operational officer below the Department Head.'
      else 'Assigned workload-balanced operational officer below Department Head.'
    end,
    p_citizen_id
  );

  insert into public.complaint_sla_events (
    complaint_id, event_type, due_at, previous_status, new_status, actor_user_id, details
  ) values (
    v_complaint_id, 'deadline_set', v_now + interval '7 days', null, v_status,
    p_citizen_id, jsonb_build_object('sla_duration_days', 7)
  );

  return jsonb_build_object(
    'id', v_complaint_id,
    'reference_number', v_reference,
    'status', v_status,
    'department_id', v_department_id,
    'assigned_officer_id', v_officer_id,
    'routing_status', case when v_department_id is null or v_officer_id is null then 'pending_review' else 'routed' end,
    'sla_due_at', v_now + interval '7 days'
  );
end;
$$;

revoke all on function public.submit_citizen_complaint(uuid,uuid,uuid,text,text,uuid,numeric,numeric,text,text,numeric,boolean,text,smallint) from public, anon;
grant execute on function public.submit_citizen_complaint(uuid,uuid,uuid,text,text,uuid,numeric,numeric,text,text,numeric,boolean,text,smallint) to authenticated;

create or replace function public.process_overdue_complaints()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_complaint record;
  v_head uuid;
  v_count integer := 0;
begin
  if pg_try_advisory_xact_lock(hashtext('apla_sla_checker')) is not true then
    return 0;
  end if;

  for v_complaint in
    select * from public.complaints
    where sla_due_at is not null
      and sla_due_at < pg_catalog.now()
      and status not in ('resolved', 'closed', 'rejected')
      and department_id is not null
      and (escalation_status is null or escalation_status in ('none', 'pending'))
    for update skip locked
  loop
    update public.complaints
    set sla_status = 'overdue', breached_at = coalesce(breached_at, pg_catalog.now()),
        escalation_status = 'pending', last_escalated_at = pg_catalog.now(), updated_at = pg_catalog.now()
    where id = v_complaint.id;

    select head.user_id into v_head
    from public.staff_profiles head
    join public.staff_ward_assignments assignment
      on assignment.staff_user_id = head.user_id
     and assignment.ward_id = v_complaint.ward_id
    where head.department_id = v_complaint.department_id
      and head.role = 'department_head'
      and head.active and head.approved and not head.force_password_change
    order by head.updated_at asc nulls last, head.user_id asc
    limit 1;

    if v_head is null then
      insert into public.complaint_escalations (
        complaint_id, department_id, escalation_type, stage, overdue_days, status, error_message, processed_at
      ) values (
        v_complaint.id, v_complaint.department_id, 'missing_department_head', 1,
        greatest(0, ceil(extract(epoch from pg_catalog.now() - v_complaint.sla_due_at) / 86400.0)::integer),
        'failed', 'No active Department Head is configured for this department and ward.', pg_catalog.now()
      ) on conflict (complaint_id, escalation_type, stage) do nothing;

      update public.complaints set escalation_status = 'failed' where id = v_complaint.id;

      insert into public.complaint_notifications (
        recipient_user_id, complaint_id, department_id, type, title, message
      )
      select sp.user_id, v_complaint.id, v_complaint.department_id,
             'sla_breach', 'Main System Administrator fallback - Department Head missing',
             'Complaint ' || v_complaint.reference_number || ' exceeded SLA and no Department Head was configured.'
      from public.staff_profiles sp
      where sp.is_main_system_admin and sp.active and sp.approved;
    else
      insert into public.complaint_escalations (
        complaint_id, recipient_user_id, department_id, escalation_type, stage,
        overdue_days, status, processed_at
      ) values (
        v_complaint.id, v_head, v_complaint.department_id, 'sla_breach', 1,
        greatest(0, ceil(extract(epoch from pg_catalog.now() - v_complaint.sla_due_at) / 86400.0)::integer),
        'sent', pg_catalog.now()
      ) on conflict (complaint_id, escalation_type, stage) do nothing;

      update public.complaints set escalation_status = 'sent' where id = v_complaint.id;

      insert into public.complaint_sla_events (
        complaint_id, event_type, previous_due_at, due_at, previous_status,
        new_status, actor_user_id, details
      ) values (
        v_complaint.id, 'breach', v_complaint.sla_due_at, v_complaint.sla_due_at,
        v_complaint.status, v_complaint.status, v_head,
        jsonb_build_object('recipient_user_id', v_head, 'reason', 'SLA deadline exceeded')
      );

      insert into public.complaint_notifications (
        recipient_user_id, complaint_id, department_id, type, title, message
      ) values (
        v_head, v_complaint.id, v_complaint.department_id, 'sla_breach',
        'SLA breach',
        'Complaint ' || v_complaint.reference_number || ' exceeded its 7-day SLA deadline.'
      ) on conflict do nothing;
    end if;

    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$$;

revoke all on function public.process_overdue_complaints() from public, anon, authenticated;
grant execute on function public.process_overdue_complaints() to service_role;

commit;

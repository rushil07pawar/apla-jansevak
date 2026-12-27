-- Add department ownership to complaint categories and make complaint routing
-- derive its department from the selected category.
-- Apply only to a separately verified development Supabase project.
-- Existing departments, complaints, and category records are preserved.

begin;

alter table public.complaint_categories
  add column if not exists department_id uuid
    references public.departments(id) on delete restrict;

with category_departments as (
  select c.id as category_id,
         min(r.department_id::text)::uuid as department_id
  from public.complaint_categories c
  join public.complaint_routing_rules r
    on (
      r.category_id = c.id
      or r.subcategory_id in (
        select s.id from public.complaint_subcategories s where s.category_id = c.id
      )
    )
   and r.is_active
  group by c.id
  having count(distinct r.department_id) = 1
)
update public.complaint_categories c
set department_id = mapped.department_id
from category_departments mapped
where c.id = mapped.category_id
  and c.department_id is null;

do $$
begin
  if exists (
    select 1 from public.complaint_categories where department_id is null
  ) then
    raise exception
      'Every existing complaint category must map to exactly one existing department through complaint_routing_rules before applying migration 016';
  end if;
end;
$$;

alter table public.complaint_categories
  alter column department_id set not null;

create index if not exists complaint_categories_department_active_idx
  on public.complaint_categories (department_id, is_active, name);

with initial_categories (department_code, code, name) as (
  values
    ('CONSTRUCTION', 'CONSTRUCTION_ROAD_DAMAGE', 'Road damage'),
    ('CONSTRUCTION', 'CONSTRUCTION_FOOTPATH', 'Footpath issues'),
    ('CONSTRUCTION', 'CONSTRUCTION_ENCROACHMENT', 'Encroachment'),
    ('CONSTRUCTION', 'CONSTRUCTION_PUBLIC_INFRA', 'Public infrastructure'),
    ('ELECTRICITY', 'ELECTRICITY_STREETLIGHT', 'Streetlight issues'),
    ('ELECTRICITY', 'ELECTRICITY_HAZARDS', 'Electrical hazards'),
    ('SANITATION', 'SANITATION_GARBAGE', 'Garbage problems'),
    ('SANITATION', 'SANITATION_CLEANLINESS', 'Public cleanliness'),
    ('WATER_DRAINAGE', 'WATER_SUPPLY', 'Water Supply'),
    ('WATER_DRAINAGE', 'DRAINAGE', 'Drainage'),
    ('GARDEN', 'GARDEN_PARK_MAINTENANCE', 'Park maintenance'),
    ('GARDEN', 'GARDEN_TREES_PLANTS', 'Trees and plants'),
    ('EMERGENCY', 'EMERGENCY_PUBLIC_SAFETY', 'Public safety hazards'),
    ('EMERGENCY', 'EMERGENCY_INCIDENTS', 'Emergency incidents')
)
insert into public.complaint_categories (department_id, code, name)
select department.id, initial.code, initial.name
from initial_categories initial
join public.departments department on department.code = initial.department_code
on conflict do nothing;

with initial_subcategories (department_code, category_name, code, name) as (
  values
    ('CONSTRUCTION', 'Road damage', 'INIT_ROAD_DAMAGE_POTHOLES', 'Potholes'),
    ('CONSTRUCTION', 'Road damage', 'INIT_ROAD_DAMAGE_DAMAGED_ROADS', 'Damaged roads'),
    ('CONSTRUCTION', 'Road damage', 'INIT_ROAD_DAMAGE_SURFACE_WEAR', 'Road surface deterioration'),
    ('CONSTRUCTION', 'Footpath issues', 'INIT_FOOTPATH_BROKEN', 'Broken footpaths'),
    ('CONSTRUCTION', 'Encroachment', 'INIT_PUBLIC_ENCROACHMENT', 'Public encroachment'),
    ('CONSTRUCTION', 'Public infrastructure', 'INIT_PUBLIC_DAMAGED_STRUCTURES', 'Damaged public structures'),
    ('ELECTRICITY', 'Streetlight issues', 'INIT_STREETLIGHT_NOT_WORKING', 'Streetlight not working'),
    ('ELECTRICITY', 'Streetlight issues', 'INIT_STREETLIGHT_DAMAGED', 'Damaged streetlight'),
    ('ELECTRICITY', 'Streetlight issues', 'INIT_STREETLIGHT_FLICKERING', 'Flickering streetlight'),
    ('ELECTRICITY', 'Electrical hazards', 'INIT_ELECTRICAL_EXPOSED_WIRES', 'Exposed electrical wires'),
    ('ELECTRICITY', 'Electrical hazards', 'INIT_ELECTRICAL_DAMAGED_EQUIPMENT', 'Damaged electrical equipment'),
    ('SANITATION', 'Garbage problems', 'INIT_GARBAGE_NOT_COLLECTED', 'Garbage not collected'),
    ('SANITATION', 'Garbage problems', 'INIT_GARBAGE_ACCUMULATION', 'Garbage accumulation'),
    ('SANITATION', 'Garbage problems', 'INIT_GARBAGE_OPEN_DUMPING', 'Open dumping'),
    ('SANITATION', 'Public cleanliness', 'INIT_CLEANLINESS_DIRTY_AREAS', 'Dirty public areas'),
    ('SANITATION', 'Public cleanliness', 'INIT_CLEANLINESS_OVERFLOWING_BINS', 'Overflowing public dustbins'),
    ('WATER_DRAINAGE', 'Water Supply', 'INIT_WATER_NO_SUPPLY', 'No water supply'),
    ('WATER_DRAINAGE', 'Water Supply', 'INIT_WATER_IRREGULAR_SUPPLY', 'Irregular water supply'),
    ('WATER_DRAINAGE', 'Water Supply', 'INIT_WATER_LOW_PRESSURE', 'Low water pressure'),
    ('WATER_DRAINAGE', 'Water Supply', 'INIT_WATER_LEAKAGE', 'Water leakage'),
    ('WATER_DRAINAGE', 'Drainage', 'INIT_DRAIN_BLOCKAGE', 'Drain blockage'),
    ('WATER_DRAINAGE', 'Drainage', 'INIT_DRAIN_OVERFLOW', 'Overflowing drains'),
    ('WATER_DRAINAGE', 'Drainage', 'INIT_DRAIN_DAMAGED_SYSTEM', 'Damaged drainage system'),
    ('GARDEN', 'Park maintenance', 'INIT_PARK_POOR_MAINTENANCE', 'Poor maintenance'),
    ('GARDEN', 'Park maintenance', 'INIT_PARK_DAMAGED_BENCHES', 'Damaged benches'),
    ('GARDEN', 'Park maintenance', 'INIT_PARK_DAMAGED_PLAYGROUND', 'Damaged playground equipment'),
    ('GARDEN', 'Trees and plants', 'INIT_TREES_FALLEN', 'Fallen trees'),
    ('GARDEN', 'Trees and plants', 'INIT_TREES_OVERGROWN', 'Overgrown vegetation'),
    ('EMERGENCY', 'Public safety hazards', 'INIT_SAFETY_FALLEN_STRUCTURES', 'Fallen structures'),
    ('EMERGENCY', 'Public safety hazards', 'INIT_SAFETY_DANGEROUS_INFRA', 'Dangerous public infrastructure'),
    ('EMERGENCY', 'Emergency incidents', 'INIT_EMERGENCY_FLOODING', 'Flooding'),
    ('EMERGENCY', 'Emergency incidents', 'INIT_EMERGENCY_OTHER_HAZARDS', 'Other urgent hazards')
)
insert into public.complaint_subcategories (category_id, code, name)
select category.id, initial.code, initial.name
from initial_subcategories initial
join public.departments department on department.code = initial.department_code
join public.complaint_categories category
  on category.department_id = department.id
 and category.name = initial.category_name
on conflict do nothing;

create unique index if not exists complaint_subcategories_id_category_unique
  on public.complaint_subcategories (id, category_id);

alter table public.complaints
  add column if not exists category_id uuid
    references public.complaint_categories(id) on delete restrict,
  add column if not exists subcategory_id uuid;

update public.complaints complaint
set category_id = category.id,
    subcategory_id = subcategory.id
from public.complaint_categories category
join public.complaint_subcategories subcategory
  on subcategory.category_id = category.id
where complaint.category_id is null
  and complaint.subcategory_id is null
  and complaint.category = category.name
  and complaint.subcategory = subcategory.name;

do $$
begin
  if not exists (
    select 1 from pg_catalog.pg_constraint
    where conname = 'complaints_subcategory_category_fkey'
      and conrelid = 'public.complaints'::regclass
  ) then
    alter table public.complaints
      add constraint complaints_subcategory_category_fkey
      foreign key (subcategory_id, category_id)
      references public.complaint_subcategories(id, category_id)
      on delete restrict;
  end if;
end;
$$;

do $$
begin
  if not exists (
    select 1 from pg_catalog.pg_constraint
    where conname = 'complaints_category_subcategory_pair_check'
      and conrelid = 'public.complaints'::regclass
  ) then
    alter table public.complaints
      add constraint complaints_category_subcategory_pair_check
      check ((category_id is null) = (subcategory_id is null));
  end if;
end;
$$;

create index if not exists complaints_category_subcategory_idx
  on public.complaints (category_id, subcategory_id);

drop policy if exists "read active complaint categories"
  on public.complaint_categories;
create policy "read active complaint categories"
on public.complaint_categories for select to authenticated
using (is_active);

drop policy if exists "read active complaint subcategories"
  on public.complaint_subcategories;
create policy "read active complaint subcategories"
on public.complaint_subcategories for select to authenticated
using (
  is_active
  and exists (
    select 1 from public.complaint_categories category
    where category.id = category_id and category.is_active
  )
);

create or replace function public.manage_complaint_catalog(
  p_actor uuid,
  p_entity text,
  p_action text,
  p_id uuid default null,
  p_department_id uuid default null,
  p_category_id uuid default null,
  p_name text default null,
  p_name_mr text default null,
  p_is_active boolean default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_code text;
  v_name text := nullif(pg_catalog.btrim(p_name), '');
  v_name_mr text := nullif(pg_catalog.btrim(p_name_mr), '');
  v_row jsonb;
  v_old_department_id uuid;
  v_old_category_id uuid;
begin
  if not exists (
    select 1 from public.staff_profiles staff
    where staff.user_id = p_actor
      and staff.is_main_system_admin
      and staff.role = 'administrator'
      and staff.active
      and staff.approved
      and not staff.force_password_change
  ) then
    raise exception using errcode = '42501',
      message = 'Main System Administrator authorization required';
  end if;

  if p_entity is null or p_entity not in ('category', 'subcategory')
     or p_action is null or p_action not in ('create', 'update', 'set_active') then
    raise exception using errcode = '22023', message = 'Invalid complaint catalog operation';
  end if;
  if p_action = 'set_active' then
    if p_id is null or p_is_active is null then
      raise exception using errcode = '22023', message = 'A catalog ID and active state are required';
    end if;
  elsif v_name is null
     or pg_catalog.char_length(v_name) < 2
     or pg_catalog.char_length(v_name) > case when p_entity = 'category' then 120 else 160 end
     or pg_catalog.char_length(coalesce(v_name_mr, '')) > 180 then
    raise exception using errcode = '22023', message = 'Enter a valid complaint category or subcategory name';
  end if;

  if p_entity = 'category' then
    if p_action in ('create', 'update') then
      if p_department_id is null or not exists (
        select 1 from public.departments where id = p_department_id
      ) then
        raise exception using errcode = '22023', message = 'Select an existing department';
      end if;
    end if;

    if p_action = 'create' then
      v_code := pg_catalog.upper(pg_catalog.left(
        pg_catalog.btrim(pg_catalog.regexp_replace(v_name, '[^A-Za-z0-9]+', '_', 'g'), '_'),
        23
      ) || '_' || pg_catalog.left(pg_catalog.replace(public.gen_random_uuid()::text, '-', ''), 8));
      if pg_catalog.char_length(pg_catalog.regexp_replace(v_name, '[^A-Za-z0-9]', '', 'g')) < 2 then
        raise exception using errcode = '22023', message = 'Category name must contain at least two English letters or digits';
      end if;
      insert into public.complaint_categories (
        department_id, code, name, name_mr
      ) values (
        p_department_id, v_code, v_name, v_name_mr
      )
      returning pg_catalog.jsonb_build_object(
        'id', id, 'department_id', department_id, 'code', code, 'name', name,
        'name_mr', name_mr, 'is_active', is_active, 'created_at', created_at,
        'updated_at', updated_at
      ) into v_row;
    elsif p_action = 'update' then
      select department_id into v_old_department_id
      from public.complaint_categories
      where id = p_id;
      if not found then
        raise exception using errcode = 'P0002', message = 'Complaint category not found';
      end if;
      if p_department_id is distinct from v_old_department_id then
        raise exception using errcode = '22023', message = 'A category department cannot be changed after creation';
      end if;
      update public.complaint_categories
      set name = v_name,
          name_mr = v_name_mr,
          updated_at = pg_catalog.now()
      where id = p_id
      returning pg_catalog.jsonb_build_object(
        'id', id, 'department_id', department_id, 'code', code, 'name', name,
        'name_mr', name_mr, 'is_active', is_active, 'created_at', created_at,
        'updated_at', updated_at
      ) into v_row;
    else
      update public.complaint_categories
      set is_active = p_is_active,
          updated_at = pg_catalog.now()
      where id = p_id
      returning pg_catalog.jsonb_build_object(
        'id', id, 'department_id', department_id, 'code', code, 'name', name,
        'name_mr', name_mr, 'is_active', is_active, 'created_at', created_at,
        'updated_at', updated_at
      ) into v_row;
    end if;
  else
    if p_action = 'create' then
      if p_category_id is null or not exists (
        select 1 from public.complaint_categories
        where id = p_category_id and is_active
      ) then
        raise exception using errcode = '22023', message = 'Select an active parent category';
      end if;
      v_code := pg_catalog.upper(pg_catalog.left(
        pg_catalog.btrim(pg_catalog.regexp_replace(v_name, '[^A-Za-z0-9]+', '_', 'g'), '_'),
        39
      ) || '_' || pg_catalog.left(pg_catalog.replace(public.gen_random_uuid()::text, '-', ''), 8));
      if pg_catalog.char_length(pg_catalog.regexp_replace(v_name, '[^A-Za-z0-9]', '', 'g')) < 2 then
        raise exception using errcode = '22023', message = 'Subcategory name must contain at least two English letters or digits';
      end if;
      insert into public.complaint_subcategories (
        category_id, code, name, name_mr
      ) values (
        p_category_id, v_code, v_name, v_name_mr
      )
      returning pg_catalog.jsonb_build_object(
        'id', id, 'category_id', category_id, 'code', code, 'name', name,
        'name_mr', name_mr, 'is_active', is_active, 'created_at', created_at
      ) into v_row;
    elsif p_action = 'update' then
      select category_id into v_old_category_id
      from public.complaint_subcategories
      where id = p_id;
      if not found then
        raise exception using errcode = 'P0002', message = 'Complaint subcategory not found';
      end if;
      if p_category_id is distinct from v_old_category_id then
        raise exception using errcode = '22023', message = 'A subcategory parent cannot be changed; deactivate it and create a new subcategory';
      end if;
      update public.complaint_subcategories
      set name = v_name,
          name_mr = v_name_mr
      where id = p_id
      returning pg_catalog.jsonb_build_object(
        'id', id, 'category_id', category_id, 'code', code, 'name', name,
        'name_mr', name_mr, 'is_active', is_active, 'created_at', created_at
      ) into v_row;
    else
      update public.complaint_subcategories
      set is_active = p_is_active
      where id = p_id
      returning pg_catalog.jsonb_build_object(
        'id', id, 'category_id', category_id, 'code', code, 'name', name,
        'name_mr', name_mr, 'is_active', is_active, 'created_at', created_at
      ) into v_row;
    end if;
  end if;

  if v_row is null then
    raise exception using errcode = 'P0002', message = 'Complaint catalog record not found';
  end if;

  insert into public.admin_audit_logs (
    actor_user_id, action, target_type, target_id, details
  ) values (
    p_actor,
    'complaint_catalog.' || p_entity || '.' || p_action,
    'complaint_' || p_entity,
    v_row ->> 'id',
    jsonb_build_object('after', v_row)
  );
  return v_row;
end;
$$;

revoke all on function public.manage_complaint_catalog(
  uuid, text, text, uuid, uuid, uuid, text, text, boolean
) from public, anon, authenticated;
grant execute on function public.manage_complaint_catalog(
  uuid, text, text, uuid, uuid, uuid, text, text, boolean
) to service_role;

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
  v_assigner_id uuid;
  v_now timestamptz := pg_catalog.now();
begin
  if auth.uid() is null or auth.uid() <> p_citizen_id then
    raise exception using errcode = '42501', message = 'Verified citizen identity required';
  end if;
  if p_category_id is null or p_subcategory_id is null
     or not exists (
       select 1
       from public.complaint_subcategories subcategory
       join public.complaint_categories category
         on category.id = subcategory.category_id
       where subcategory.id = p_subcategory_id
         and subcategory.category_id = p_category_id
         and subcategory.is_active
         and category.is_active
     ) then
    raise exception using errcode = '22023',
      message = 'Valid active category and matching subcategory required';
  end if;
  if p_title is null or char_length(btrim(p_title)) not between 5 and 160
     or p_description is null or char_length(btrim(p_description)) not between 10 and 5000
     or p_location_verified is distinct from true
     or p_latitude is null or p_longitude is null
     or p_latitude not between -90 and 90 or p_longitude not between -180 and 180
     or p_location_source not in ('image_exif', 'device_gps', 'manual_pin') then
    raise exception using errcode = '22023', message = 'Invalid complaint submission';
  end if;
  if not exists (
    select 1 from public.wards where id = p_ward_id and is_active
  ) then
    raise exception using errcode = '22023', message = 'Valid active ward required';
  end if;

  select category.department_id into v_department_id
  from public.complaint_categories category
  where category.id = p_category_id and category.is_active;
  if v_department_id is null then
    raise exception using errcode = '22023',
      message = 'The selected complaint category has no responsible department';
  end if;

  perform pg_advisory_xact_lock(hashtext('apla_complaint_reference'));
  select count(*) + 1 into v_sequence
  from public.complaints
  where created_at >= make_timestamptz(v_year, 1, 1, 0, 0, 0, 'UTC');
  v_reference := 'AJ-' || v_year || '-' || lpad(v_sequence::text, 5, '0');

  select rule.id into v_rule_id
  from public.complaint_routing_rules rule
  where rule.is_active
    and rule.department_id = v_department_id
    and rule.category_id = p_category_id
    and (rule.subcategory_id = p_subcategory_id or rule.subcategory_id is null)
    and (rule.ward_id = p_ward_id or rule.ward_id is null)
    and (rule.priority = p_priority or rule.priority is null)
  order by rule.rule_order,
           (rule.subcategory_id is not null) desc,
           (rule.ward_id is not null) desc,
           (rule.priority is not null) desc
  limit 1;

  select subordinate.user_id
    into v_officer_id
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
    and subordinate.role in (
      'supervising_officer', 'junior_section_officer', 'assigned_staff', 'supervisor', 'staff'
    )
  group by subordinate.user_id
  order by count(active_assignment.id) asc,
           subordinate.updated_at asc nulls last,
           subordinate.user_id asc
  limit 1;

  if v_officer_id is not null then
    select staff.user_id into v_assigner_id
    from public.staff_profiles staff
    where staff.is_main_system_admin
      and staff.role = 'administrator'
      and staff.active and staff.approved
      and not staff.force_password_change
    limit 1;
    if v_assigner_id is null then
      raise exception using errcode = '23514',
        message = 'An active Main System Administrator is required to record automatic assignment';
    end if;
    v_status := 'assigned';
  end if;

  insert into public.complaints (
    id, citizen_id, department_id, ward_id, title, description,
    category, subcategory, category_id, subcategory_id,
    reference_number, severity, priority, status, routing_status,
    latitude, longitude, formatted_address, location_source,
    location_accuracy_meters, location_verified, image_gps_extraction_status,
    submitted_at, sla_due_at, sla_status, escalation_status
  )
  select
    v_complaint_id, p_citizen_id, v_department_id, p_ward_id,
    btrim(p_title), btrim(p_description), category.name, subcategory.name,
    category.id, subcategory.id, v_reference, p_priority, p_priority, v_status,
    case when v_officer_id is null then 'pending_review' else 'routed' end,
    p_latitude, p_longitude, btrim(p_formatted_address), p_location_source,
    p_location_accuracy_meters, p_location_verified, p_image_gps_status,
    v_now, v_now + interval '7 days', 'active', 'none'
  from public.complaint_categories category
  join public.complaint_subcategories subcategory
    on subcategory.category_id = category.id
  where category.id = p_category_id
    and subcategory.id = p_subcategory_id;

  insert into public.complaint_status_history (
    complaint_id, previous_status, new_status, changed_by, event_type, note
  ) values (
    v_complaint_id, null, v_status, p_citizen_id, 'status',
    case when v_officer_id is null
      then 'Complaint submitted and placed in pending routing review.'
      else 'Complaint submitted and assigned to an operational officer.'
    end
  );

  if v_officer_id is not null then
    insert into public.complaint_assignments (
      complaint_id, staff_user_id, assigned_by, assigned_at
    ) values (
      v_complaint_id, v_officer_id, v_assigner_id, v_now
    ) on conflict do nothing;

    insert into public.complaint_status_history (
      complaint_id, previous_status, new_status, changed_by, event_type,
      previous_assignee_id, new_assignee_id, details
    ) values (
      v_complaint_id, 'submitted', 'assigned', p_citizen_id, 'assignment',
      null, v_officer_id,
      jsonb_build_object(
        'reason', 'workload-balanced operational officer in the category department',
        'ward_id', p_ward_id
      )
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
    select staff.user_id, v_complaint_id, v_department_id, 'pending_review',
           'Complaint pending routing',
           'Complaint ' || v_reference || ' has no eligible operational officer and requires routing review.'
    from public.staff_profiles staff
    where staff.is_main_system_admin and staff.active and staff.approved;
  end if;

  insert into public.complaint_routing_history (
    complaint_id, rule_id, department_id, status, reason, routed_by
  ) values (
    v_complaint_id, v_rule_id, v_department_id,
    case when v_officer_id is null then 'pending_review' else 'routed' end,
    case when v_officer_id is null
      then 'Department was derived from the selected category; no eligible operational officer was available.'
      else 'Department was derived from the selected category and an operational officer was assigned.'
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
    'routing_status', case when v_officer_id is null then 'pending_review' else 'routed' end,
    'sla_due_at', v_now + interval '7 days'
  );
end;
$$;

revoke all on function public.submit_citizen_complaint(
  uuid, uuid, uuid, text, text, uuid, numeric, numeric, text, text,
  numeric, boolean, text, smallint
) from public, anon;
grant execute on function public.submit_citizen_complaint(
  uuid, uuid, uuid, text, text, uuid, numeric, numeric, text, text,
  numeric, boolean, text, smallint
) to authenticated;

commit;

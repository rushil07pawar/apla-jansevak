-- Manual, additive repair for complaint categories and department routing.
-- Inspect the preflight results before running this file in Supabase SQL Editor.
-- This file intentionally does not create complaint_routing_rules: the
-- department on complaint_categories is the authoritative routing source.
--
-- Compatibility notes from the live schema:
--   * departments.id is UUID; departments.code/name are existing columns.
--   * complaints already has department_id, category text, and location columns.
--   * complaint_categories and complaint_subcategories were absent.
--   * complaint.category is limited to 80 characters, so category_name has the
--     same limit. `name`, `code`, and `name_mr` are retained for the app API.
--   * complaint_assignments refers to a specific staff member, not a department.
--     This script routes to a department and records status history, but does
--     not invent a staff assignee or an assigned_by administrator.

-- Preflight: list the existing departments this seed set expects to use.
with expected_departments (department_code, expected_name) as (
  values
    ('CONSTRUCTION', 'Construction Department'),
    ('ELECTRICITY', 'Electricity Department'),
    ('SANITATION', 'Sanitation Department'),
    ('WATER_DRAINAGE', 'Water Supply and Drainage Department'),
    ('GARDEN', 'Garden Department'),
    ('EMERGENCY', 'Emergency Management Department')
)
select expected.department_code,
       expected.expected_name,
       department.id as matched_department_id,
       department.name as actual_department_name,
       (department.id is not null) as department_matched
from expected_departments expected
left join public.departments department
  on department.code = expected.department_code
order by expected.department_code;

begin;

-- Create the parent table before adding complaint foreign keys.
create table if not exists public.complaint_categories (
  id uuid primary key default gen_random_uuid(),
  department_id uuid not null
    references public.departments(id) on delete restrict,
  category_name text not null
    check (char_length(btrim(category_name)) between 2 and 80),
  -- Compatibility aliases used by the current citizen/admin API.
  name text not null,
  code text not null unique
    default ('CAT_' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 12))),
  name_mr text,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.complaint_subcategories (
  id uuid primary key default gen_random_uuid(),
  category_id uuid not null
    references public.complaint_categories(id) on delete restrict,
  subcategory_name text not null
    check (char_length(btrim(subcategory_name)) between 2 and 160),
  -- Compatibility aliases used by the current citizen/admin API.
  name text not null,
  code text not null unique
    default ('SUB_' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 12))),
  name_mr text,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create or replace function public.sync_complaint_category_names()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    if new.category_name is null then
      new.category_name := new.name;
    elsif new.name is null then
      new.name := new.category_name;
    end if;
  elsif new.category_name is distinct from old.category_name
        and new.name is not distinct from old.name then
    new.name := new.category_name;
  elsif new.name is distinct from old.name
        and new.category_name is not distinct from old.category_name then
    new.category_name := new.name;
  end if;

  if new.category_name is null or new.name is null
     or btrim(new.category_name) is distinct from btrim(new.name) then
    raise exception using
      errcode = '22023',
      message = 'category_name and name must contain the same value';
  end if;

  new.category_name := btrim(new.category_name);
  new.name := new.category_name;
  return new;
end;
$$;

create or replace function public.sync_complaint_subcategory_names()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    if new.subcategory_name is null then
      new.subcategory_name := new.name;
    elsif new.name is null then
      new.name := new.subcategory_name;
    end if;
  elsif new.subcategory_name is distinct from old.subcategory_name
        and new.name is not distinct from old.name then
    new.name := new.subcategory_name;
  elsif new.name is distinct from old.name
        and new.subcategory_name is not distinct from old.subcategory_name then
    new.subcategory_name := new.name;
  end if;

  if new.subcategory_name is null or new.name is null
     or btrim(new.subcategory_name) is distinct from btrim(new.name) then
    raise exception using
      errcode = '22023',
      message = 'subcategory_name and name must contain the same value';
  end if;

  new.subcategory_name := btrim(new.subcategory_name);
  new.name := new.subcategory_name;
  return new;
end;
$$;

do $$
begin
  if not exists (
    select 1 from pg_catalog.pg_trigger
    where tgrelid = 'public.complaint_categories'::regclass
      and tgname = 'complaint_categories_sync_names'
      and not tgisinternal
  ) then
    execute 'create trigger complaint_categories_sync_names
      before insert or update on public.complaint_categories
      for each row execute function public.sync_complaint_category_names()';
  end if;

  if not exists (
    select 1 from pg_catalog.pg_trigger
    where tgrelid = 'public.complaint_subcategories'::regclass
      and tgname = 'complaint_subcategories_sync_names'
      and not tgisinternal
  ) then
    execute 'create trigger complaint_subcategories_sync_names
      before insert or update on public.complaint_subcategories
      for each row execute function public.sync_complaint_subcategory_names()';
  end if;

  if not exists (
    select 1 from pg_catalog.pg_trigger
    where tgrelid = 'public.complaint_categories'::regclass
      and tgname = 'complaint_categories_updated_at'
      and not tgisinternal
  ) then
    execute 'create trigger complaint_categories_updated_at
      before update on public.complaint_categories
      for each row execute function public.set_updated_at()';
  end if;

  if not exists (
    select 1 from pg_catalog.pg_trigger
    where tgrelid = 'public.complaint_subcategories'::regclass
      and tgname = 'complaint_subcategories_updated_at'
      and not tgisinternal
  ) then
    execute 'create trigger complaint_subcategories_updated_at
      before update on public.complaint_subcategories
      for each row execute function public.set_updated_at()';
  end if;
end;
$$;

create unique index if not exists complaint_categories_department_name_unique
  on public.complaint_categories
    (department_id, (lower(btrim(category_name))));
create index if not exists complaint_categories_department_active_idx
  on public.complaint_categories (department_id, is_active, category_name);

create unique index if not exists complaint_subcategories_category_name_unique
  on public.complaint_subcategories
    (category_id, (lower(btrim(subcategory_name))));
create unique index if not exists complaint_subcategories_id_category_unique
  on public.complaint_subcategories (id, category_id);
create index if not exists complaint_subcategories_category_active_idx
  on public.complaint_subcategories (category_id, is_active, subcategory_name);

-- Add nullable references; legacy complaints remain valid and unchanged.
alter table public.complaints
  add column if not exists category_id uuid,
  add column if not exists subcategory_id uuid,
  add column if not exists subcategory text,
  add column if not exists formatted_address text,
  add column if not exists location_source text,
  add column if not exists location_accuracy_meters numeric(10,2),
  add column if not exists location_verified boolean,
  add column if not exists image_gps_extraction_status text,
  add column if not exists priority smallint;

do $$
begin
  if not exists (
    select 1 from pg_catalog.pg_constraint
    where conrelid = 'public.complaints'::regclass
      and conname = 'complaints_category_id_fkey'
  ) then
    alter table public.complaints
      add constraint complaints_category_id_fkey
      foreign key (category_id)
      references public.complaint_categories(id) on delete restrict;
  end if;

  if not exists (
    select 1 from pg_catalog.pg_constraint
    where conrelid = 'public.complaints'::regclass
      and conname = 'complaints_subcategory_category_fkey'
  ) then
    alter table public.complaints
      add constraint complaints_subcategory_category_fkey
      foreign key (subcategory_id, category_id)
      references public.complaint_subcategories(id, category_id)
      on delete restrict;
  end if;

  if not exists (
    select 1 from pg_catalog.pg_constraint
    where conrelid = 'public.complaints'::regclass
      and conname = 'complaints_category_subcategory_pair_check'
  ) then
    alter table public.complaints
      add constraint complaints_category_subcategory_pair_check
      check ((category_id is null) = (subcategory_id is null));
  end if;
end;
$$;

create index if not exists complaints_category_subcategory_idx
  on public.complaints (category_id, subcategory_id);

create or replace function public.route_complaint_from_category()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_category public.complaint_categories%rowtype;
  v_subcategory public.complaint_subcategories%rowtype;
  v_selection_changed boolean := (tg_op = 'INSERT');
begin
  if new.category_id is null and new.subcategory_id is null then
    return new;
  end if;

  if new.category_id is null or new.subcategory_id is null then
    raise exception using
      errcode = '22023',
      message = 'A complaint must include both category_id and subcategory_id';
  end if;

  select * into v_category
  from public.complaint_categories
  where id = new.category_id;

  select * into v_subcategory
  from public.complaint_subcategories
  where id = new.subcategory_id;

  if v_category.id is null or v_subcategory.id is null
     or v_subcategory.category_id <> v_category.id then
    raise exception using
      errcode = '22023',
      message = 'The selected subcategory does not belong to the selected category';
  end if;

  if tg_op = 'UPDATE' then
    v_selection_changed :=
      new.category_id is distinct from old.category_id
      or new.subcategory_id is distinct from old.subcategory_id;
  end if;

  if v_selection_changed and (not v_category.is_active or not v_subcategory.is_active) then
    raise exception using
      errcode = '22023',
      message = 'Only active categories and subcategories can be selected';
  end if;

  if char_length(v_category.category_name) > 80 then
    raise exception using
      errcode = '22023',
      message = 'Category name exceeds the existing complaints.category limit of 80 characters';
  end if;

  -- Always overwrite any supplied department with the category's department.
  new.department_id := v_category.department_id;
  new.category := v_category.category_name;
  new.subcategory := v_subcategory.subcategory_name;
  return new;
end;
$$;

do $$
begin
  if not exists (
    select 1 from pg_catalog.pg_trigger
    where tgrelid = 'public.complaints'::regclass
      and tgname = 'complaints_category_department_routing'
      and not tgisinternal
  ) then
    execute 'create trigger complaints_category_department_routing
      before insert or update on public.complaints
      for each row execute function public.route_complaint_from_category()';
  end if;
end;
$$;

create or replace function public.prevent_used_category_department_change()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.department_id is distinct from old.department_id
     and exists (
       select 1 from public.complaints complaint
       where complaint.category_id = old.id
     ) then
    raise exception using
      errcode = '23514',
      message = 'A category department cannot change after complaints reference it';
  end if;
  return new;
end;
$$;

do $$
begin
  if not exists (
    select 1 from pg_catalog.pg_trigger
    where tgrelid = 'public.complaint_categories'::regclass
      and tgname = 'complaint_categories_keep_used_department'
      and not tgisinternal
  ) then
    execute 'create trigger complaint_categories_keep_used_department
      before update of department_id on public.complaint_categories
      for each row execute function public.prevent_used_category_department_change()';
  end if;
end;
$$;

-- Current submission code uses this metadata table after storing photos.
create table if not exists public.complaint_attachments (
  id uuid primary key default gen_random_uuid(),
  complaint_id uuid not null
    references public.complaints(id) on delete cascade,
  storage_path text not null,
  attachment_type text not null default 'complaint'
    check (attachment_type in ('complaint', 'resolution')),
  content_type text not null
    check (content_type in ('image/jpeg', 'image/png', 'image/webp')),
  byte_size integer not null
    check (byte_size between 1 and 5242880),
  exif_latitude numeric(9,6),
  exif_longitude numeric(9,6),
  exif_status text not null default 'not_processed'
    check (exif_status in ('found', 'missing', 'invalid', 'not_processed')),
  uploaded_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (complaint_id, storage_path)
);

create index if not exists complaint_attachments_complaint_idx
  on public.complaint_attachments (complaint_id, created_at);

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
  v_name text := nullif(pg_catalog.btrim(p_name), '');
  v_name_mr text := nullif(pg_catalog.btrim(p_name_mr), '');
  v_existing_department_id uuid;
  v_existing_category_id uuid;
  v_row jsonb;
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
    raise exception using
      errcode = '42501',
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
     or (p_entity = 'category' and pg_catalog.char_length(v_name) > 80)
     or (p_entity = 'subcategory' and pg_catalog.char_length(v_name) > 160)
     or pg_catalog.char_length(coalesce(v_name_mr, '')) > 180 then
    raise exception using errcode = '22023', message = 'Enter a valid category or subcategory name';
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
      insert into public.complaint_categories
        (department_id, category_name, name, name_mr)
      values
        (p_department_id, v_name, v_name, v_name_mr)
      returning jsonb_build_object(
        'id', id, 'department_id', department_id, 'code', code,
        'category_name', category_name, 'name', name, 'name_mr', name_mr,
        'is_active', is_active, 'created_at', created_at, 'updated_at', updated_at
      ) into v_row;
    elsif p_action = 'update' then
      select department_id into v_existing_department_id
      from public.complaint_categories where id = p_id;
      if not found then
        raise exception using errcode = 'P0002', message = 'Complaint category not found';
      end if;
      if p_department_id is distinct from v_existing_department_id then
        raise exception using errcode = '22023',
          message = 'A category department cannot be changed after creation';
      end if;
      update public.complaint_categories
      set category_name = v_name, name = v_name, name_mr = v_name_mr
      where id = p_id
      returning jsonb_build_object(
        'id', id, 'department_id', department_id, 'code', code,
        'category_name', category_name, 'name', name, 'name_mr', name_mr,
        'is_active', is_active, 'created_at', created_at, 'updated_at', updated_at
      ) into v_row;
    else
      update public.complaint_categories
      set is_active = p_is_active
      where id = p_id
      returning jsonb_build_object(
        'id', id, 'department_id', department_id, 'code', code,
        'category_name', category_name, 'name', name, 'name_mr', name_mr,
        'is_active', is_active, 'created_at', created_at, 'updated_at', updated_at
      ) into v_row;
    end if;
  elsif p_action = 'create' then
    if p_category_id is null or not exists (
      select 1 from public.complaint_categories
      where id = p_category_id and is_active
    ) then
      raise exception using errcode = '22023', message = 'Select an active parent category';
    end if;
    insert into public.complaint_subcategories
      (category_id, subcategory_name, name, name_mr)
    values
      (p_category_id, v_name, v_name, v_name_mr)
    returning jsonb_build_object(
      'id', id, 'category_id', category_id, 'code', code,
      'subcategory_name', subcategory_name, 'name', name, 'name_mr', name_mr,
      'is_active', is_active, 'created_at', created_at, 'updated_at', updated_at
    ) into v_row;
  elsif p_action = 'update' then
    select category_id into v_existing_category_id
    from public.complaint_subcategories where id = p_id;
    if not found then
      raise exception using errcode = 'P0002', message = 'Complaint subcategory not found';
    end if;
    if p_category_id is distinct from v_existing_category_id then
      raise exception using errcode = '22023',
        message = 'A subcategory parent cannot be changed after creation';
    end if;
    update public.complaint_subcategories
    set subcategory_name = v_name, name = v_name, name_mr = v_name_mr
    where id = p_id
    returning jsonb_build_object(
      'id', id, 'category_id', category_id, 'code', code,
      'subcategory_name', subcategory_name, 'name', name, 'name_mr', name_mr,
      'is_active', is_active, 'created_at', created_at, 'updated_at', updated_at
    ) into v_row;
  else
    update public.complaint_subcategories
    set is_active = p_is_active
    where id = p_id
    returning jsonb_build_object(
      'id', id, 'category_id', category_id, 'code', code,
      'subcategory_name', subcategory_name, 'name', name, 'name_mr', name_mr,
      'is_active', is_active, 'created_at', created_at, 'updated_at', updated_at
    ) into v_row;
  end if;

  if v_row is null then
    raise exception using errcode = 'P0002', message = 'Complaint catalog record not found';
  end if;

  insert into public.admin_audit_logs
    (actor_user_id, action, target_type, target_id, details)
  values
    (p_actor, 'complaint_catalog.' || p_entity || '.' || p_action,
     'complaint_' || p_entity, v_row ->> 'id',
     jsonb_build_object('after', v_row));

  return v_row;
end;
$$;

revoke all on function public.manage_complaint_catalog(
  uuid, text, text, uuid, uuid, uuid, text, text, boolean
) from public, anon, authenticated;
grant execute on function public.manage_complaint_catalog(
  uuid, text, text, uuid, uuid, uuid, text, text, boolean
) to service_role;

-- The existing server submits through this RPC. The trigger above owns the
-- department decision and overwrites any caller-supplied department value.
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
  v_complaint_id uuid;
  v_department_id uuid;
  v_category_name text;
  v_subcategory_name text;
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
     or p_location_source is null
     or p_location_source not in ('image_exif', 'device_gps', 'manual_pin')
     or (p_location_accuracy_meters is not null and p_location_accuracy_meters < 0)
     or p_image_gps_status is null
     or p_image_gps_status not in ('found', 'missing', 'invalid', 'not_processed')
     or p_priority is null
     or p_priority not between 1 and 5 then
    raise exception using errcode = '22023', message = 'Invalid complaint submission';
  end if;

  if not exists (
    select 1 from public.wards where id = p_ward_id and is_active
  ) then
    raise exception using errcode = '22023', message = 'Valid active ward required';
  end if;

  select category.category_name, subcategory.subcategory_name
  into v_category_name, v_subcategory_name
  from public.complaint_categories category
  join public.complaint_subcategories subcategory
    on subcategory.category_id = category.id
  where category.id = p_category_id
    and subcategory.id = p_subcategory_id
    and category.is_active
    and subcategory.is_active;

  insert into public.complaints (
    citizen_id, department_id, ward_id, title, description, category,
    category_id, subcategory_id, subcategory, severity, status, latitude,
    longitude, formatted_address, location_source, location_accuracy_meters,
    location_verified, image_gps_extraction_status, priority
  ) values (
    p_citizen_id, null, p_ward_id, btrim(p_title), btrim(p_description),
    v_category_name, p_category_id, p_subcategory_id, v_subcategory_name,
    p_priority, 'submitted', p_latitude, p_longitude,
    nullif(btrim(p_formatted_address), ''), p_location_source,
    p_location_accuracy_meters, p_location_verified, p_image_gps_status,
    p_priority
  )
  returning id, department_id into v_complaint_id, v_department_id;

  insert into public.complaint_status_history (
    complaint_id, previous_status, new_status, changed_by, event_type, note
  ) values (
    v_complaint_id, null, 'submitted', p_citizen_id, 'status',
    'Complaint submitted and routed to the department configured on its category.'
  );

  return jsonb_build_object(
    'id', v_complaint_id,
    'status', 'submitted',
    'category_id', p_category_id,
    'subcategory_id', p_subcategory_id,
    'department_id', v_department_id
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

-- Safe initial catalog: exact department codes, generated IDs, and no updates.
with initial_categories (department_code, code, category_name) as (
  values
    ('CONSTRUCTION', 'CONSTRUCTION_ROAD_DAMAGE', 'Road Damage'),
    ('CONSTRUCTION', 'CONSTRUCTION_FOOTPATH', 'Footpath Issues'),
    ('CONSTRUCTION', 'CONSTRUCTION_PUBLIC_INFRA', 'Public Infrastructure'),
    ('ELECTRICITY', 'ELECTRICITY_STREETLIGHT', 'Streetlight Issues'),
    ('ELECTRICITY', 'ELECTRICITY_HAZARDS', 'Electrical Hazards'),
    ('SANITATION', 'SANITATION_GARBAGE', 'Garbage Problems'),
    ('SANITATION', 'SANITATION_CLEANLINESS', 'Public Cleanliness'),
    ('WATER_DRAINAGE', 'WATER_DRAINAGE_SUPPLY', 'Water Supply'),
    ('WATER_DRAINAGE', 'WATER_DRAINAGE_DRAINS', 'Drainage'),
    ('GARDEN', 'GARDEN_PARK_MAINTENANCE', 'Park Maintenance'),
    ('GARDEN', 'GARDEN_TREES_PLANTS', 'Trees and Plants'),
    ('EMERGENCY', 'EMERGENCY_PUBLIC_SAFETY', 'Public Safety Hazards'),
    ('EMERGENCY', 'EMERGENCY_INCIDENTS', 'Emergency Incidents')
)
insert into public.complaint_categories
  (department_id, code, category_name, name)
select department.id, initial.code, initial.category_name, initial.category_name
from initial_categories initial
join public.departments department
  on department.code = initial.department_code
on conflict do nothing;

with initial_subcategories (department_code, category_name, code, subcategory_name) as (
  values
    ('CONSTRUCTION', 'Road Damage', 'CONSTRUCTION_ROAD_POTHOLES', 'Potholes'),
    ('CONSTRUCTION', 'Road Damage', 'CONSTRUCTION_ROAD_DAMAGED', 'Damaged Roads'),
    ('CONSTRUCTION', 'Road Damage', 'CONSTRUCTION_ROAD_SURFACE', 'Road Surface Deterioration'),
    ('CONSTRUCTION', 'Footpath Issues', 'CONSTRUCTION_FOOTPATH_BROKEN', 'Broken Footpaths'),
    ('CONSTRUCTION', 'Footpath Issues', 'CONSTRUCTION_FOOTPATH_ENCROACHMENT', 'Encroachment'),
    ('CONSTRUCTION', 'Public Infrastructure', 'CONSTRUCTION_PUBLIC_DAMAGED', 'Damaged Public Structures'),
    ('ELECTRICITY', 'Streetlight Issues', 'ELECTRICITY_LIGHT_NOT_WORKING', 'Streetlight Not Working'),
    ('ELECTRICITY', 'Streetlight Issues', 'ELECTRICITY_LIGHT_DAMAGED', 'Damaged Streetlight'),
    ('ELECTRICITY', 'Streetlight Issues', 'ELECTRICITY_LIGHT_FLICKERING', 'Flickering Streetlight'),
    ('ELECTRICITY', 'Electrical Hazards', 'ELECTRICITY_HAZARD_WIRES', 'Exposed Electrical Wires'),
    ('ELECTRICITY', 'Electrical Hazards', 'ELECTRICITY_HAZARD_EQUIPMENT', 'Damaged Electrical Equipment'),
    ('SANITATION', 'Garbage Problems', 'SANITATION_GARBAGE_NOT_COLLECTED', 'Garbage Not Collected'),
    ('SANITATION', 'Garbage Problems', 'SANITATION_GARBAGE_ACCUMULATED', 'Garbage Accumulation'),
    ('SANITATION', 'Garbage Problems', 'SANITATION_GARBAGE_OPEN_DUMPING', 'Open Dumping'),
    ('SANITATION', 'Public Cleanliness', 'SANITATION_DIRTY_PUBLIC_AREAS', 'Dirty Public Areas'),
    ('SANITATION', 'Public Cleanliness', 'SANITATION_OVERFLOWING_DUSTBINS', 'Overflowing Public Dustbins'),
    ('WATER_DRAINAGE', 'Water Supply', 'WATER_NO_SUPPLY', 'No Water Supply'),
    ('WATER_DRAINAGE', 'Water Supply', 'WATER_IRREGULAR_SUPPLY', 'Irregular Water Supply'),
    ('WATER_DRAINAGE', 'Water Supply', 'WATER_LOW_PRESSURE', 'Low Water Pressure'),
    ('WATER_DRAINAGE', 'Water Supply', 'WATER_LEAKAGE', 'Water Leakage'),
    ('WATER_DRAINAGE', 'Drainage', 'DRAIN_BLOCKAGE', 'Drain Blockage'),
    ('WATER_DRAINAGE', 'Drainage', 'DRAIN_OVERFLOW', 'Overflowing Drains'),
    ('WATER_DRAINAGE', 'Drainage', 'DRAIN_DAMAGED_SYSTEM', 'Damaged Drainage System'),
    ('GARDEN', 'Park Maintenance', 'GARDEN_PARK_POOR_MAINTENANCE', 'Poor Maintenance'),
    ('GARDEN', 'Park Maintenance', 'GARDEN_PARK_DAMAGED_BENCHES', 'Damaged Benches'),
    ('GARDEN', 'Park Maintenance', 'GARDEN_PARK_PLAYGROUND', 'Damaged Playground Equipment'),
    ('GARDEN', 'Trees and Plants', 'GARDEN_TREES_FALLEN', 'Fallen Trees'),
    ('GARDEN', 'Trees and Plants', 'GARDEN_TREES_OVERGROWN', 'Overgrown Vegetation'),
    ('EMERGENCY', 'Public Safety Hazards', 'EMERGENCY_SAFETY_FALLEN', 'Fallen Structures'),
    ('EMERGENCY', 'Public Safety Hazards', 'EMERGENCY_SAFETY_DANGEROUS_INFRA', 'Dangerous Public Infrastructure'),
    ('EMERGENCY', 'Emergency Incidents', 'EMERGENCY_INCIDENTS_FLOODING', 'Flooding'),
    ('EMERGENCY', 'Emergency Incidents', 'EMERGENCY_INCIDENTS_OTHER_HAZARDS', 'Other Urgent Hazards')
)
insert into public.complaint_subcategories
  (category_id, code, subcategory_name, name)
select category.id, initial.code, initial.subcategory_name, initial.subcategory_name
from initial_subcategories initial
join public.departments department
  on department.code = initial.department_code
join public.complaint_categories category
  on category.department_id = department.id
 and lower(btrim(category.category_name)) = lower(btrim(initial.category_name))
on conflict do nothing;

-- RLS: authenticated citizens may read active catalog entries. An authorized
-- Main System Administrator may also read inactive entries and manage records.
alter table public.complaint_categories enable row level security;
alter table public.complaint_subcategories enable row level security;
alter table public.complaint_attachments enable row level security;

revoke all on table public.complaint_categories,
  public.complaint_subcategories,
  public.complaint_attachments
from public, anon, authenticated, service_role;

grant select, insert, update on table
  public.complaint_categories, public.complaint_subcategories
to authenticated;
grant select on table public.complaint_attachments to authenticated;
grant select, insert, update on table
  public.complaint_categories, public.complaint_subcategories,
  public.complaint_attachments
to service_role;

do $$
begin
  if not exists (
    select 1 from pg_catalog.pg_policy
    where polrelid = 'public.complaint_categories'::regclass
      and polname = 'complaint_categories_read_active_or_admin'
  ) then
    execute 'create policy complaint_categories_read_active_or_admin
      on public.complaint_categories for select to authenticated
      using (is_active or public.is_main_system_administrator())';
  end if;

  if not exists (
    select 1 from pg_catalog.pg_policy
    where polrelid = 'public.complaint_categories'::regclass
      and polname = 'complaint_categories_insert_admin'
  ) then
    execute 'create policy complaint_categories_insert_admin
      on public.complaint_categories for insert to authenticated
      with check (public.is_main_system_administrator())';
  end if;

  if not exists (
    select 1 from pg_catalog.pg_policy
    where polrelid = 'public.complaint_categories'::regclass
      and polname = 'complaint_categories_update_admin'
  ) then
    execute 'create policy complaint_categories_update_admin
      on public.complaint_categories for update to authenticated
      using (public.is_main_system_administrator())
      with check (public.is_main_system_administrator())';
  end if;

  if not exists (
    select 1 from pg_catalog.pg_policy
    where polrelid = 'public.complaint_subcategories'::regclass
      and polname = 'complaint_subcategories_read_active_or_admin'
  ) then
    execute 'create policy complaint_subcategories_read_active_or_admin
      on public.complaint_subcategories for select to authenticated
      using (
        public.is_main_system_administrator()
        or (
          is_active and exists (
            select 1 from public.complaint_categories category
            where category.id = category_id and category.is_active
          )
        )
      )';
  end if;

  if not exists (
    select 1 from pg_catalog.pg_policy
    where polrelid = 'public.complaint_subcategories'::regclass
      and polname = 'complaint_subcategories_insert_admin'
  ) then
    execute 'create policy complaint_subcategories_insert_admin
      on public.complaint_subcategories for insert to authenticated
      with check (public.is_main_system_administrator())';
  end if;

  if not exists (
    select 1 from pg_catalog.pg_policy
    where polrelid = 'public.complaint_subcategories'::regclass
      and polname = 'complaint_subcategories_update_admin'
  ) then
    execute 'create policy complaint_subcategories_update_admin
      on public.complaint_subcategories for update to authenticated
      using (public.is_main_system_administrator())
      with check (public.is_main_system_administrator())';
  end if;

  if not exists (
    select 1 from pg_catalog.pg_policy
    where polrelid = 'public.complaint_attachments'::regclass
      and polname = 'complaint_attachments_read_own_or_authorized'
  ) then
    execute 'create policy complaint_attachments_read_own_or_authorized
      on public.complaint_attachments for select to authenticated
      using (
        exists (
          select 1 from public.complaints complaint
          where complaint.id = complaint_id
            and (
              complaint.citizen_id = (select auth.uid())
              or public.staff_authorized_for_complaint(
                complaint.department_id, complaint.ward_id
              )
            )
        )
      )';
  end if;
end;
$$;

revoke all on function public.sync_complaint_category_names()
  from public, anon, authenticated;
revoke all on function public.sync_complaint_subcategory_names()
  from public, anon, authenticated;
revoke all on function public.route_complaint_from_category()
  from public, anon, authenticated;
revoke all on function public.prevent_used_category_department_change()
  from public, anon, authenticated;

commit;

-- Verification queries: run after the transaction commits successfully.

-- 1. Confirm both catalog tables and their columns exist.
select table_name, column_name, data_type, is_nullable
from information_schema.columns
where table_schema = 'public'
  and table_name in ('complaint_categories', 'complaint_subcategories')
order by table_name, ordinal_position;

-- 2. Verify category-to-department relationships and seed categories.
select department.code as department_code,
       department.name as department_name,
       category.id as category_id,
       category.category_name,
       category.is_active
from public.complaint_categories category
join public.departments department on department.id = category.department_id
order by department.code, category.category_name;

-- 3. Verify category-to-subcategory relationships and initial seed records.
select department.code as department_code,
       category.category_name,
       subcategory.id as subcategory_id,
       subcategory.subcategory_name,
       subcategory.is_active
from public.complaint_subcategories subcategory
join public.complaint_categories category on category.id = subcategory.category_id
join public.departments department on department.id = category.department_id
order by department.code, category.category_name, subcategory.subcategory_name;

-- 4. Show expected department codes that were not present and thus were skipped.
with expected_departments (department_code, expected_name) as (
  values
    ('CONSTRUCTION', 'Construction Department'),
    ('ELECTRICITY', 'Electricity Department'),
    ('SANITATION', 'Sanitation Department'),
    ('WATER_DRAINAGE', 'Water Supply and Drainage Department'),
    ('GARDEN', 'Garden Department'),
    ('EMERGENCY', 'Emergency Management Department')
)
select expected.department_code, expected.expected_name
from expected_departments expected
left join public.departments department
  on department.code = expected.department_code
where department.id is null
order by expected.department_code;

-- 5. Verify nullable complaint references, foreign keys, and indexes.
select column_name, data_type, is_nullable
from information_schema.columns
where table_schema = 'public'
  and table_name = 'complaints'
  and column_name in ('category_id', 'subcategory_id', 'department_id')
order by column_name;

select constraint_name, constraint_type
from information_schema.table_constraints
where table_schema = 'public'
  and table_name in ('complaints', 'complaint_categories', 'complaint_subcategories')
  and constraint_type in ('FOREIGN KEY', 'PRIMARY KEY', 'UNIQUE', 'CHECK')
order by table_name, constraint_name;

select tablename, indexname, indexdef
from pg_catalog.pg_indexes
where schemaname = 'public'
  and tablename in (
    'complaints', 'complaint_categories', 'complaint_subcategories',
    'complaint_attachments'
  )
order by tablename, indexname;

-- 6. Verify RLS is enabled and inspect the resulting policies.
select relation.relname as table_name,
       relation.relrowsecurity as rls_enabled,
       policy.polname as policy_name,
       policy.polcmd as command,
       pg_catalog.pg_get_expr(policy.polqual, policy.polrelid) as using_expression,
       pg_catalog.pg_get_expr(policy.polwithcheck, policy.polrelid) as check_expression
from pg_catalog.pg_class relation
join pg_catalog.pg_namespace namespace on namespace.oid = relation.relnamespace
left join pg_catalog.pg_policy policy on policy.polrelid = relation.oid
where namespace.nspname = 'public'
  and relation.relname in (
    'complaint_categories', 'complaint_subcategories', 'complaint_attachments'
  )
order by relation.relname, policy.polname;

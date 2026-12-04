-- Additive civic complaint workflow: categories, location, attachments, routing, SLA, escalations and notifications.
-- Apply only to a separately verified development Supabase project.
-- Preserves existing complaint, staff, citizen and administrator records.

begin;

alter table public.complaints
  add column if not exists reference_number text,
  add column if not exists subcategory text,
  add column if not exists formatted_address text,
  add column if not exists location_source text,
  add column if not exists location_accuracy_meters numeric(10,2),
  add column if not exists location_verified boolean not null default false,
  add column if not exists image_gps_extraction_status text,
  add column if not exists submitted_at timestamptz,
  add column if not exists assigned_at timestamptz,
  add column if not exists accepted_at timestamptz,
  add column if not exists in_progress_at timestamptz,
  add column if not exists resolved_at timestamptz,
  add column if not exists closed_at timestamptz,
  add column if not exists reopened_at timestamptz,
  add column if not exists resolution_remarks text,
  add column if not exists pending_review_reason text,
  add column if not exists priority smallint not null default 3
    check (priority between 1 and 5),
  add column if not exists routing_status text not null default 'pending_review'
    check (routing_status in ('routed', 'pending_review', 'manual_review')),
  add column if not exists sla_due_at timestamptz,
  add column if not exists sla_status text not null default 'active'
    check (sla_status in ('active', 'met', 'overdue', 'paused')),
  add column if not exists breached_at timestamptz,
  add column if not exists escalation_status text not null default 'none'
    check (escalation_status in ('none', 'pending', 'sent', 'failed')),
  add column if not exists last_escalated_at timestamptz,
  add column if not exists reopen_count integer not null default 0;

update public.complaints
set submitted_at = coalesce(submitted_at, created_at),
    sla_due_at = coalesce(sla_due_at, coalesce(submitted_at, created_at) + interval '7 days')
where submitted_at is null or sla_due_at is null;

alter table public.complaints
  drop constraint if exists complaints_status_check;

update public.complaints set status = 'accepted' where status = 'acknowledged';

alter table public.complaints
  add constraint complaints_status_check
  check (status in (
    'submitted', 'assigned', 'accepted', 'in_progress', 'resolved', 'closed',
    'rejected', 'reopened', 'awaiting_citizen_info', 'pending_review'
  )),
  add constraint complaints_location_source_check
  check (location_source is null or location_source in ('image_exif', 'device_gps', 'manual_pin')),
  add constraint complaints_location_accuracy_check
  check (location_accuracy_meters is null or location_accuracy_meters >= 0),
  add constraint complaints_image_exif_status_check
  check (image_gps_extraction_status is null or image_gps_extraction_status in ('found', 'missing', 'invalid', 'not_processed'));

create unique index if not exists complaints_reference_number_unique
  on public.complaints (reference_number) where reference_number is not null;
create index if not exists complaints_sla_overdue_idx
  on public.complaints (sla_due_at, sla_status, status)
  where status not in ('resolved', 'closed', 'rejected');
create index if not exists complaints_routing_idx
  on public.complaints (routing_status, department_id, ward_id, category, subcategory);
create index if not exists complaints_location_idx
  on public.complaints (ward_id, latitude, longitude);

create table if not exists public.complaint_categories (
  id uuid primary key default gen_random_uuid(),
  code text not null unique check (code ~ '^[A-Z0-9_]{2,32}$'),
  name text not null unique check (char_length(trim(name)) between 2 and 120),
  name_mr text,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.complaint_subcategories (
  id uuid primary key default gen_random_uuid(),
  category_id uuid not null references public.complaint_categories(id) on delete cascade,
  code text not null unique check (code ~ '^[A-Z0-9_]{2,48}$'),
  name text not null check (char_length(trim(name)) between 2 and 160),
  name_mr text,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (category_id, lower(name))
);

insert into public.complaint_categories (code, name, name_mr) values
  ('CONSTRUCTION', 'Construction / Roads', 'बांधकाम / रस्ते'),
  ('WATER_SUPPLY', 'Water Supply', 'पाणीपुरवठा'),
  ('CLEANING', 'Cleaning / Swachhata', 'स्वच्छता'),
  ('ELECTRICAL', 'Electrical', 'विद्युत'),
  ('GARDEN', 'Garden / Udyan', 'उद्यान'),
  ('EMERGENCY', 'Emergency', 'आपत्कालीन')
on conflict (code) do update set name = excluded.name, name_mr = excluded.name_mr;

insert into public.complaint_subcategories (category_id, code, name, name_mr)
select c.id, v.code, v.name, v.name_mr
from public.complaint_categories c
join (values
  ('CONSTRUCTION', 'POTHOLE', 'Pothole', 'खड्डा'),
  ('CONSTRUCTION', 'ROAD_DAMAGE', 'Damaged road', 'दुषित रस्ता'),
  ('CONSTRUCTION', 'FOOTPATH_DAMAGE', 'Footpath damage', 'फूटपाथ नुकसान'),
  ('WATER_SUPPLY', 'WATER_LEAKAGE', 'Water leakage', 'पाण्याची गळती'),
  ('WATER_SUPPLY', 'PIPE_DAMAGE', 'Pipeline damage', 'पाइपलाइन नुकसान'),
  ('WATER_SUPPLY', 'WATER_SHORTAGE', 'Water shortage', 'पाण्याची कमतरता'),
  ('WATER_SUPPLY', 'DRAINAGE_BLOCKAGE', 'Drainage blockage', 'निचरा अडथळा'),
  ('CLEANING', 'GARBAGE_ACCUMULATION', 'Garbage accumulation', 'कचरा संचय'),
  ('CLEANING', 'BIN_OVERFLOW', 'Overflowing garbage bin', 'कचरा टाकी ओव्हरफ्लो'),
  ('CLEANING', 'WASTE_COLLECTION', 'Waste collection', 'कचरा संकलन'),
  ('CLEANING', 'PUBLIC_SANITATION', 'Public sanitation', 'सार्वजनिक स्वच्छता'),
  ('ELECTRICAL', 'STREETLIGHT_FAILURE', 'Streetlight not working', 'रस्त्यावरील दिवा बंद'),
  ('ELECTRICAL', 'DAMAGE_INFRASTRUCTURE', 'Damaged electrical infrastructure', 'विद्युत पायाभूत नुकसान'),
  ('GARDEN', 'GARDEN_MAINTENANCE', 'Garden maintenance', 'उद्यान देखभाल'),
  ('GARDEN', 'DAMAGED_TREE', 'Damaged tree', 'जखमी झाड'),
  ('GARDEN', 'PARK_CLEANLINESS', 'Park cleanliness', 'पार्क स्वच्छता'),
  ('EMERGENCY', 'CIVIC_EMERGENCY', 'Civic emergency', 'नागरी आपत्कालीन'),
  ('EMERGENCY', 'INFRASTRUCTURE_EMERGENCY', 'Emergency infrastructure problem', 'आपत्कालीन पायाभूत समस्या')
) v(category_code, code, name, name_mr) on v.category_code = c.code
on conflict (code) do nothing;

create table if not exists public.complaint_routing_rules (
  id uuid primary key default gen_random_uuid(),
  category_id uuid references public.complaint_categories(id) on delete cascade,
  subcategory_id uuid references public.complaint_subcategories(id) on delete cascade,
  department_id uuid not null references public.departments(id) on delete restrict,
  ward_id uuid references public.wards(id) on delete restrict,
  priority smallint check (priority between 1 and 5),
  is_active boolean not null default true,
  rule_order integer not null default 100 check (rule_order >= 0),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (category_id is not null or subcategory_id is not null)
);

create unique index if not exists complaint_routing_rules_unique_scope
  on public.complaint_routing_rules (
    coalesce(category_id, '00000000-0000-0000-0000-000000000000'),
    coalesce(subcategory_id, '00000000-0000-0000-0000-000000000000'),
    department_id,
    coalesce(ward_id, '00000000-0000-0000-0000-000000000000'),
    coalesce(priority, 0)
  );
create index if not exists complaint_routing_rules_match_idx
  on public.complaint_routing_rules (is_active, rule_order, category_id, subcategory_id, ward_id, priority);

insert into public.complaint_routing_rules (category_id, subcategory_id, department_id)
select c.id, s.id, d.id
from public.complaint_categories c
join public.complaint_subcategories s on s.category_id = c.id
join public.departments d on d.code = case c.code
  when 'CONSTRUCTION' then 'CONSTRUCTION'
  when 'WATER_SUPPLY' then 'WATER_DRAINAGE'
  when 'CLEANING' then 'SANITATION'
  when 'ELECTRICAL' then 'ELECTRICITY'
  when 'GARDEN' then 'GARDEN'
  when 'EMERGENCY' then 'EMERGENCY'
end
on conflict do nothing;

create table if not exists public.complaint_routing_history (
  id uuid primary key default gen_random_uuid(),
  complaint_id uuid not null references public.complaints(id) on delete cascade,
  rule_id uuid references public.complaint_routing_rules(id) on delete set null,
  department_id uuid references public.departments(id) on delete set null,
  previous_department_id uuid references public.departments(id) on delete set null,
  status text not null check (status in ('routed', 'pending_review', 'manual_review', 'reassigned')),
  reason text,
  routed_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);
create unique index if not exists complaint_routing_history_current_unique
  on public.complaint_routing_history (complaint_id)
  where status in ('routed', 'pending_review', 'manual_review');
create index if not exists complaint_routing_history_complaint_idx
  on public.complaint_routing_history (complaint_id, created_at desc);

create table if not exists public.complaint_attachments (
  id uuid primary key default gen_random_uuid(),
  complaint_id uuid not null references public.complaints(id) on delete cascade,
  storage_path text not null,
  attachment_type text not null check (attachment_type in ('complaint', 'resolution')),
  content_type text not null check (content_type in ('image/jpeg', 'image/png', 'image/webp')),
  byte_size integer not null check (byte_size > 0 and byte_size <= 5242880),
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

create table if not exists public.complaint_escalations (
  id uuid primary key default gen_random_uuid(),
  complaint_id uuid not null references public.complaints(id) on delete cascade,
  recipient_user_id uuid references auth.users(id) on delete set null,
  department_id uuid references public.departments(id) on delete set null,
  escalation_type text not null default 'sla_breach'
    check (escalation_type in ('sla_breach', 'manual', 'missing_department_head')),
  stage integer not null default 1 check (stage >= 1),
  overdue_days integer not null default 0 check (overdue_days >= 0),
  status text not null check (status in ('pending', 'sent', 'failed')),
  error_message text,
  processed_at timestamptz,
  created_at timestamptz not null default now(),
  unique (complaint_id, escalation_type, stage)
);
create index if not exists complaint_escalations_complaint_idx
  on public.complaint_escalations (complaint_id, created_at desc);

create table if not exists public.complaint_notifications (
  id uuid primary key default gen_random_uuid(),
  recipient_user_id uuid not null references auth.users(id) on delete cascade,
  complaint_id uuid references public.complaints(id) on delete cascade,
  department_id uuid references public.departments(id) on delete set null,
  type text not null check (type in (
    'complaint_submitted', 'complaint_assigned', 'complaint_accepted',
    'complaint_status_changed', 'complaint_resolved', 'complaint_reopened',
    'sla_breach', 'complaint_escalated', 'complaint_reassigned', 'pending_review'
  )),
  title text not null check (char_length(trim(title)) between 2 and 160),
  message text not null check (char_length(trim(message)) between 2 and 2000),
  read_at timestamptz,
  delivery_status text not null default 'pending'
    check (delivery_status in ('pending', 'sent', 'failed')),
  created_at timestamptz not null default now()
);
create index if not exists complaint_notifications_recipient_idx
  on public.complaint_notifications (recipient_user_id, read_at, created_at desc);
create index if not exists complaint_notifications_complaint_idx
  on public.complaint_notifications (complaint_id, created_at desc);

create table if not exists public.complaint_sla_events (
  id uuid primary key default gen_random_uuid(),
  complaint_id uuid not null references public.complaints(id) on delete cascade,
  event_type text not null check (event_type in ('deadline_set', 'breach', 'resolved', 'reopened', 'reassigned', 'config_changed')),
  previous_due_at timestamptz,
  due_at timestamptz,
  previous_status text,
  new_status text,
  actor_user_id uuid references auth.users(id) on delete set null,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists complaint_sla_events_complaint_idx
  on public.complaint_sla_events (complaint_id, created_at desc);

alter table public.complaint_status_history
  drop constraint if exists complaint_status_history_new_status_check;

update public.complaint_status_history set new_status = 'accepted' where new_status = 'acknowledged';
update public.complaint_status_history set previous_status = 'accepted' where previous_status = 'acknowledged';

alter table public.complaint_status_history
  add constraint complaint_status_history_new_status_check
  check (new_status in (
    'submitted', 'assigned', 'accepted', 'in_progress', 'resolved', 'closed',
    'rejected', 'reopened', 'awaiting_citizen_info', 'pending_review'
  ));

alter table public.complaints
  drop constraint if exists complaints_location_coordinates_check;

-- Repeatable reference number and submission defaults.
create or replace function public.generate_complaint_reference()
returns text
language plpgsql
volatile
set search_path = ''
security invoker
as $$
declare
  v_year integer := extract(year from pg_catalog.now() at time zone 'UTC');
  v_sequence bigint;
begin
  select coalesce(count(*) + 1, 1)
  into v_sequence
  from public.complaints
  where created_at >= make_timestamptz(v_year, 1, 1, 0, 0, 0, 'UTC');
  return 'AJ-' || v_year || '-' || lpad(v_sequence::text, 5, '0');
end;
$$;

create or replace function public.set_complaint_workflow_defaults()
returns trigger
language plpgsql
set search_path = ''
security invoker
as $$
begin
  if new.submitted_at is null then
    new.submitted_at := coalesce(new.created_at, pg_catalog.now());
  end if;
  if new.sla_due_at is null then
    new.sla_due_at := new.submitted_at + interval '7 days';
  end if;
  return new;
end;
$$;

-- The trigger is intentionally omitted: reference allocation is performed atomically by the submit RPC.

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
  v_category_code text;
  v_subcategory_code text;
  v_sequence bigint;
  v_year integer := extract(year from pg_catalog.now() at time zone 'UTC');
  v_status text := 'submitted';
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
    v_status := 'assigned';
  else
    v_status := 'pending_review';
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
    case when v_department_id is null then 'pending_review' else 'routed' end,
    p_latitude, p_longitude, btrim(p_formatted_address), p_location_source,
    p_location_accuracy_meters, p_location_verified, p_image_gps_status,
    pg_catalog.now(), pg_catalog.now() + interval '7 days', 'active', 'none'
  from public.complaint_categories c
  join public.complaint_subcategories s on s.category_id = c.id
  where c.id = p_category_id and s.id = p_subcategory_id;

  insert into public.complaint_status_history (
    complaint_id, previous_status, new_status, changed_by, event_type, note
  ) values (v_complaint_id, null, v_status, p_citizen_id, 'status', 'Complaint submitted');

  insert into public.complaint_routing_history (
    complaint_id, rule_id, department_id, status, reason, routed_by
  ) values (
    v_complaint_id, v_rule_id, v_department_id,
    case when v_department_id is null then 'pending_review' else 'routed' end,
    case when v_department_id is null then 'No unique active routing rule matched.' else 'Matched active deterministic routing rule.' end,
    p_citizen_id
  );

  insert into public.complaint_sla_events (
    complaint_id, event_type, due_at, previous_status, new_status, actor_user_id, details
  ) values (
    v_complaint_id, 'deadline_set', pg_catalog.now() + interval '7 days', null, v_status,
    p_citizen_id, jsonb_build_object('sla_duration_days', 7)
  );

  return jsonb_build_object(
    'id', v_complaint_id,
    'reference_number', v_reference,
    'status', v_status,
    'department_id', v_department_id,
    'routing_status', case when v_department_id is null then 'pending_review' else 'routed' end,
    'sla_due_at', pg_catalog.now() + interval '7 days'
  );
end;
$$;

revoke all on function public.submit_citizen_complaint(uuid,uuid,uuid,text,text,uuid,numeric,numeric,text,text,numeric,boolean,text,smallint) from public, anon;
grant execute on function public.submit_citizen_complaint(uuid,uuid,uuid,text,text,uuid,numeric,numeric,text,text,numeric,boolean,text,smallint) to authenticated;

alter table public.complaint_categories enable row level security;
alter table public.complaint_subcategories enable row level security;
alter table public.complaint_routing_rules enable row level security;
alter table public.complaint_routing_history enable row level security;
alter table public.complaint_attachments enable row level security;
alter table public.complaint_escalations enable row level security;
alter table public.complaint_notifications enable row level security;
alter table public.complaint_sla_events enable row level security;

revoke all on public.complaint_categories, public.complaint_subcategories, public.complaint_routing_rules,
  public.complaint_routing_history, public.complaint_attachments, public.complaint_escalations,
  public.complaint_notifications, public.complaint_sla_events
  from public, anon, authenticated;

grant select on public.complaint_categories, public.complaint_subcategories to authenticated;
grant select on public.complaint_routing_history to authenticated;
grant select on public.complaint_attachments to authenticated;
grant select on public.complaint_notifications to authenticated;
grant select, insert, update on public.complaint_escalations to service_role;

drop policy if exists "read active complaint categories" on public.complaint_categories;
create policy "read active complaint categories"
on public.complaint_categories for select to authenticated
using (is_active);

drop policy if exists "read active complaint subcategories" on public.complaint_subcategories;
create policy "read active complaint subcategories"
on public.complaint_subcategories for select to authenticated
using (is_active);

drop policy if exists "citizen reads own routing history" on public.complaint_routing_history;
create policy "citizen reads own routing history"
on public.complaint_routing_history for select to authenticated
using (exists (
  select 1 from public.complaints c
  where c.id = complaint_id and c.citizen_id = auth.uid()
));

drop policy if exists "authorized reads routing history" on public.complaint_routing_history;
create policy "authorized reads routing history"
on public.complaint_routing_history for select to authenticated
using (exists (
  select 1 from public.complaints c
  where c.id = complaint_id
    and public.staff_authorized_for_complaint(c.department_id, c.ward_id)
));

drop policy if exists "citizen reads own complaint attachments" on public.complaint_attachments;
create policy "citizen reads own complaint attachments"
on public.complaint_attachments for select to authenticated
using (exists (
  select 1 from public.complaints c
  where c.id = complaint_id and c.citizen_id = auth.uid()
));

drop policy if exists "authorized reads complaint attachments" on public.complaint_attachments;
create policy "authorized reads complaint attachments"
on public.complaint_attachments for select to authenticated
using (exists (
  select 1 from public.complaints c
  where c.id = complaint_id
    and public.staff_authorized_for_complaint(c.department_id, c.ward_id)
));

drop policy if exists "recipient reads own notifications" on public.complaint_notifications;
create policy "recipient reads own notifications"
on public.complaint_notifications for select to authenticated
using (recipient_user_id = auth.uid());

drop policy if exists "recipient updates own notifications" on public.complaint_notifications;
create policy "recipient updates own notifications"
on public.complaint_notifications for update to authenticated
using (recipient_user_id = auth.uid())
with check (recipient_user_id = auth.uid());

drop policy if exists "main administrator reads routing rules" on public.complaint_routing_rules;
create policy "main administrator reads routing rules"
on public.complaint_routing_rules for select to authenticated
using (public.is_main_system_administrator());

drop policy if exists "main administrator reads escalation records" on public.complaint_escalations;
create policy "main administrator reads escalation records"
on public.complaint_escalations for select to authenticated
using (public.is_main_system_administrator());

drop policy if exists "department head reads escalation records" on public.complaint_escalations;
create policy "department head reads escalation records"
on public.complaint_escalations for select to authenticated
using (exists (
  select 1 from public.staff_profiles sp
  where sp.user_id = auth.uid()
    and sp.department_id = department_id
    and sp.role = 'department_head'
    and sp.active and sp.approved and not sp.force_password_change
));

create or replace function public.transition_complaint_status(
  p_actor uuid,
  p_complaint_id uuid,
  p_status text,
  p_note text default null,
  p_resolution_remarks text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := p_actor;
  v_complaint public.complaints%rowtype;
  v_staff public.staff_profiles%rowtype;
  v_valid boolean := false;
begin
  if v_actor is null then
    raise exception using errcode = '42501', message = 'Authenticated staff required';
  end if;
  select * into v_complaint from public.complaints where id = p_complaint_id for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'Complaint not found';
  end if;
  select * into v_staff from public.staff_profiles
  where user_id = v_actor and active and approved and not force_password_change;
  if not found then
    raise exception using errcode = '42501', message = 'Active approved staff required';
  end if;
  if not v_staff.is_main_system_admin
     and not public.staff_authorized_for_complaint(v_complaint.department_id, v_complaint.ward_id) then
    raise exception using errcode = '42501', message = 'Department and ward access required';
  end if;

  v_valid := (
    (v_complaint.status = 'submitted' and p_status = 'assigned')
    or (v_complaint.status = 'assigned' and p_status = 'accepted')
    or (v_complaint.status = 'accepted' and p_status = 'in_progress')
    or (v_complaint.status = 'in_progress' and p_status = 'resolved')
    or (v_complaint.status = 'resolved' and p_status = 'closed')
    or (v_complaint.status in ('resolved', 'closed', 'rejected') and p_status = 'reopened')
  );
  if not v_valid then
    raise exception using errcode = '22023', message = 'Invalid complaint status transition';
  end if;

  if p_status = 'closed'
     and not v_staff.is_main_system_admin
     and v_staff.role not in ('department_head', 'supervising_officer', 'supervisor') then
    raise exception using errcode = '42501', message = 'Only authorized supervisor or administrator can close complaints';
  end if;
  if p_status = 'resolved' and (p_resolution_remarks is null or char_length(btrim(p_resolution_remarks)) < 10) then
    raise exception using errcode = '22023', message = 'Resolution remarks are required';
  end if;

  update public.complaints
  set status = p_status,
      resolution_remarks = case when p_status = 'resolved' then btrim(p_resolution_remarks) else resolution_remarks end,
      assigned_at = case when p_status = 'assigned' then pg_catalog.now() else assigned_at end,
      accepted_at = case when p_status = 'accepted' then pg_catalog.now() else accepted_at end,
      in_progress_at = case when p_status = 'in_progress' then pg_catalog.now() else in_progress_at end,
      resolved_at = case when p_status = 'resolved' then pg_catalog.now() else resolved_at end,
      closed_at = case when p_status = 'closed' then pg_catalog.now() else closed_at end,
      reopened_at = case when p_status = 'reopened' then pg_catalog.now() else reopened_at end,
      reopen_count = case when p_status = 'reopened' then reopen_count + 1 else reopen_count end,
      sla_status = case
        when p_status = 'resolved' and pg_catalog.now() <= sla_due_at then 'met'
        when p_status = 'resolved' then 'overdue'
        else sla_status
      end,
      updated_at = pg_catalog.now()
  where id = p_complaint_id;

  insert into public.complaint_status_history (
    complaint_id, previous_status, new_status, changed_by, note, event_type
  ) values (
    p_complaint_id, v_complaint.status, p_status, v_actor,
    nullif(btrim(coalesce(p_note, p_resolution_remarks, '')), ''), 'status'
  );

  if p_status = 'resolved' then
    insert into public.complaint_sla_events (
      complaint_id, event_type, previous_due_at, due_at, previous_status,
      new_status, actor_user_id, details
    ) values (
      p_complaint_id, 'resolved', v_complaint.sla_due_at, v_complaint.sla_due_at,
      v_complaint.status, p_status, v_actor,
      jsonb_build_object('before_deadline', pg_catalog.now() <= v_complaint.sla_due_at)
    );
  elsif p_status = 'reopened' then
    insert into public.complaint_sla_events (
      complaint_id, event_type, previous_due_at, due_at, previous_status,
      new_status, actor_user_id, details
    ) values (
      p_complaint_id, 'reopened', v_complaint.sla_due_at, v_complaint.sla_due_at,
      v_complaint.status, p_status, v_actor,
      jsonb_build_object('original_breach_preserved', v_complaint.breached_at is not null)
    );
  end if;

  insert into public.complaint_notifications (
    recipient_user_id, complaint_id, department_id, type, title, message
  )
  select c.citizen_id, c.id, c.department_id, 'complaint_status_changed',
         'Complaint status updated',
         'Your complaint ' || c.reference_number || ' is now ' || replace(p_status, '_', ' ') || '.'
  from public.complaints c where c.id = p_complaint_id;

  return jsonb_build_object('id', p_complaint_id, 'status', p_status);
end;
$$;

revoke all on function public.transition_complaint_status(uuid,uuid,text,text,text) from public, anon, authenticated;
grant execute on function public.transition_complaint_status(uuid,uuid,text,text,text) to service_role;

create or replace function public.reopen_complaint(
  p_complaint_id uuid,
  p_note text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null or not public.is_main_system_administrator() then
    raise exception using errcode = '42501', message = 'Main system administrator required';
  end if;
  if p_note is null or char_length(btrim(p_note)) < 10 then
    raise exception using errcode = '22023', message = 'Reopening reason is required';
  end if;
  return public.transition_complaint_status(auth.uid(), p_complaint_id, 'reopened', p_note, null);
end;
$$;

revoke all on function public.reopen_complaint(uuid,text) from public, anon;
grant execute on function public.reopen_complaint(uuid,text) to authenticated;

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
    for update skip locked
  loop
    update public.complaints
    set sla_status = 'overdue', breached_at = coalesce(breached_at, pg_catalog.now()),
        escalation_status = 'pending', last_escalated_at = pg_catalog.now(), updated_at = pg_catalog.now()
    where id = v_complaint.id;

    select sp.user_id into v_head
    from public.staff_profiles sp
    join public.staff_permissions perm
      on perm.staff_user_id = sp.user_id
     and perm.department_id = v_complaint.department_id
     and perm.ward_id = v_complaint.ward_id
     and perm.permission_code = 'complaints.read'
    join public.staff_ward_assignments swa
      on swa.staff_user_id = sp.user_id
     and swa.ward_id = v_complaint.ward_id
    where sp.department_id = v_complaint.department_id
      and sp.role = 'department_head'
      and sp.active and sp.approved and not sp.force_password_change
    limit 1;

    if v_head is null then
      insert into public.complaint_escalations (
        complaint_id, department_id, escalation_type, stage, overdue_days, status
      ) values (
        v_complaint.id, v_complaint.department_id, 'missing_department_head', 1,
        greatest(0, ceil(extract(epoch from pg_catalog.now() - v_complaint.sla_due_at) / 86400.0)::integer),
        'failed'
      )
      on conflict (complaint_id, escalation_type, stage) do nothing;

      update public.complaints
      set escalation_status = 'failed'
      where id = v_complaint.id;

      insert into public.complaint_notifications (
        recipient_user_id, complaint_id, department_id, type, title, message
      )
      select sp.user_id, v_complaint.id, v_complaint.department_id,
             'sla_breach', 'SLA breach requires review',
             'Complaint ' || v_complaint.reference_number || ' exceeded SLA but no department head was found.'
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
      )
      on conflict (complaint_id, escalation_type, stage) do nothing;

      update public.complaints
      set escalation_status = 'sent'
      where id = v_complaint.id;

      insert into public.complaint_notifications (
        recipient_user_id, complaint_id, department_id, type, title, message
      ) values (
        v_head, v_complaint.id, v_complaint.department_id, 'sla_breach',
        'SLA breach',
        'Complaint ' || v_complaint.reference_number || ' exceeded its SLA deadline.'
      )
      on conflict do nothing;
    end if;

    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$$;

revoke all on function public.process_overdue_complaints() from public, anon, authenticated;
grant execute on function public.process_overdue_complaints() to service_role;

commit;

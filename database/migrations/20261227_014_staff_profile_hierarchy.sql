begin;

alter table public.staff_profiles
  add column if not exists hierarchy_level integer;

do $$
begin
  if not exists (
    select 1
    from pg_catalog.pg_constraint
    where conrelid = 'public.staff_profiles'::regclass
      and conname = 'staff_profiles_hierarchy_level_positive_check'
  ) then
    alter table public.staff_profiles
      add constraint staff_profiles_hierarchy_level_positive_check
      check (hierarchy_level is null or hierarchy_level > 0)
      not valid;
  end if;
end;
$$;

update public.staff_profiles
set hierarchy_level = 1
where role = 'nagarsevak'
  and hierarchy_level is null;

update public.staff_profiles sp
set hierarchy_level = d.hierarchy_level + 1
from public.staff_designations d
where sp.designation_id = d.id
  and sp.role <> 'nagarsevak'
  and sp.hierarchy_level is null
  and d.hierarchy_level is not null
  and d.hierarchy_level < 2147483647;

alter table public.staff_profiles
  validate constraint staff_profiles_hierarchy_level_positive_check;

create index if not exists staff_profiles_department_hierarchy_idx
  on public.staff_profiles (department_id, hierarchy_level)
  where department_id is not null and hierarchy_level is not null;

create or replace function public.manage_staff_designation_hierarchy(
  p_actor uuid,
  p_action text,
  p_designation_id uuid default null,
  p_department_id uuid default null,
  p_name_mr text default null,
  p_name_en text default null,
  p_is_active boolean default true,
  p_hierarchy_level integer default null,
  p_account_role text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_before jsonb;
  v_after jsonb;
  v_id uuid;
  v_department_id uuid;
begin
  if not exists (
    select 1
    from public.staff_profiles
    where user_id = p_actor
      and is_main_system_admin
      and role = 'administrator'
      and active
      and approved
      and not force_password_change
  ) then
    raise exception using errcode = '42501', message = 'Main system administrator authorization required';
  end if;

  if p_action in ('create', 'update') then
    if p_department_id is null
       or nullif(btrim(p_name_mr), '') is null
       or nullif(btrim(p_name_en), '') is null
       or char_length(p_name_mr) > 180
       or char_length(p_name_en) > 180
       or (p_hierarchy_level is not null and p_hierarchy_level < 1) then
      raise exception using errcode = '22023', message = 'Provide a department, both designation names, and an optional positive designation hierarchy level';
    end if;
  elsif p_action = 'set_active' then
    if p_designation_id is null or p_is_active is null then
      raise exception using errcode = '22023', message = 'Provide a designation and its active status';
    end if;
  else
    raise exception using errcode = '22023', message = 'Unsupported designation management action';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtext('staff_hierarchy_reporting')::bigint
  );

  if p_action = 'create' then
    insert into public.staff_designations (
      department_id, name_mr, name_en, hierarchy_level, account_role
    )
    values (
      p_department_id,
      btrim(p_name_mr),
      btrim(p_name_en),
      p_hierarchy_level,
      case
        when p_hierarchy_level is null then null
        else public.staff_designation_application_role(p_department_id, p_hierarchy_level)
      end
    )
    returning id into v_id;
    v_department_id := p_department_id;
  else
    select to_jsonb(d), d.department_id
      into v_before, v_department_id
    from public.staff_designations d
    where d.id = p_designation_id
    for update;
    if not found then
      raise exception using errcode = 'P0002', message = 'Staff designation not found';
    end if;

    if p_action = 'update' then
      if v_department_id is distinct from p_department_id
         and exists (
           select 1
           from public.staff_profiles
           where designation_id = p_designation_id
         ) then
        raise exception using errcode = '23514', message = 'A designation linked to staff profiles cannot be moved to another department';
      end if;
      update public.staff_designations
      set department_id = p_department_id,
          name_mr = btrim(p_name_mr),
          name_en = btrim(p_name_en),
          hierarchy_level = p_hierarchy_level,
          account_role = case
            when p_hierarchy_level is null then null
            else public.staff_designation_application_role(p_department_id, p_hierarchy_level)
          end
      where id = p_designation_id;
      v_department_id := p_department_id;
    else
      update public.staff_designations
      set is_active = p_is_active
      where id = p_designation_id;
    end if;
    v_id := p_designation_id;
  end if;

  update public.staff_designations d
  set account_role = case
    when d.hierarchy_level is null then null
    else public.staff_designation_application_role(d.department_id, d.hierarchy_level)
  end
  where d.department_id = v_department_id
    and d.is_active;

  update public.staff_profiles sp
  set designation_mr = d.name_mr,
      designation_en = d.name_en,
      role = case
        when d.account_role in (
          'department_head',
          'supervising_officer',
          'junior_section_officer',
          'assigned_staff'
        ) then d.account_role
        when sp.role in (
          'department_head',
          'supervising_officer',
          'junior_section_officer',
          'assigned_staff',
          'supervisor',
          'staff'
        ) then sp.role
        else 'assigned_staff'
      end,
      updated_at = pg_catalog.now()
  from public.staff_designations d
  where d.id = sp.designation_id
    and d.department_id = v_department_id
    and d.is_active
    and not sp.is_main_system_admin
    and sp.role <> 'nagarsevak';

  select to_jsonb(d) into v_after
  from public.staff_designations d
  where d.id = v_id;

  insert into public.admin_audit_logs (actor_user_id, action, target_type, target_id, details)
  values (
    p_actor,
    'staff_designation.' || p_action,
    'staff_designation',
    v_id::text,
    jsonb_build_object('before', v_before, 'after', v_after)
  );
  return v_after;
end;
$$;

revoke all on function public.manage_staff_designation_hierarchy(uuid, text, uuid, uuid, text, text, boolean, integer, text)
  from public, anon, authenticated;
grant execute on function public.manage_staff_designation_hierarchy(uuid, text, uuid, uuid, text, text, boolean, integer, text)
  to service_role;

create or replace function public.manage_staff_directory_hierarchical(
  p_actor uuid,
  p_action text,
  p_staff_user_id uuid,
  p_profile jsonb default '{}'::jsonb,
  p_ward_ids uuid[] default '{}'::uuid[],
  p_permissions jsonb default '[]'::jsonb,
  p_reports_to_user_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_old jsonb;
  v_old_department_id uuid;
  v_old_designation_id uuid;
  v_old_reports_to uuid;
  v_department_id uuid;
  v_designation_id uuid;
  v_designation_department_id uuid;
  v_designation_name_mr text;
  v_designation_name_en text;
  v_designation_role text;
  v_role text;
  v_hierarchy_level integer;
  v_manager_department_id uuid;
  v_manager_hierarchy_level integer;
  v_manager_role text;
  v_manager_is_main_admin boolean;
  v_is_nagarsevak boolean;
  v_manager_id uuid;
  v_new jsonb;
  v_audit_id uuid;
begin
  if p_action <> 'upsert' then
    raise exception using errcode = '22023', message = 'Unsupported hierarchical staff management action';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtext('staff_hierarchy_reporting')::bigint
  );

  p_profile := coalesce(p_profile, '{}'::jsonb);
  select to_jsonb(sp), sp.department_id, sp.designation_id
    into v_old, v_old_department_id, v_old_designation_id
  from public.staff_profiles sp
  where sp.user_id = p_staff_user_id;
  select h.reports_to_user_id into v_old_reports_to
  from public.staff_hierarchy h
  where h.staff_user_id = p_staff_user_id;

  if v_old ->> 'is_main_system_admin' = 'true' then
    raise exception using errcode = '42501', message = 'The Main System Administrator account cannot be edited as a staff account';
  end if;

  v_is_nagarsevak := coalesce(
    p_profile ->> 'account_type' = 'nagarsevak',
    v_old ->> 'role' = 'nagarsevak'
  );
  if v_old ->> 'role' = 'nagarsevak' and not v_is_nagarsevak then
    raise exception using errcode = '22023', message = 'Nagarsevak accounts cannot be converted into departmental staff';
  end if;
  if v_old is not null and v_old ->> 'role' <> 'nagarsevak' and v_is_nagarsevak then
    raise exception using errcode = '22023', message = 'Departmental staff accounts cannot be converted into Nagarsevak';
  end if;

  v_hierarchy_level := nullif(p_profile ->> 'hierarchy_level', '')::integer;
  if v_hierarchy_level is null or v_hierarchy_level < 1 then
    raise exception using errcode = '22023', message = 'A positive staff hierarchy level is required';
  end if;

  if v_is_nagarsevak then
    if v_hierarchy_level <> 1
       or nullif(p_profile ->> 'department_id', '') is not null
       or nullif(p_profile ->> 'designation_id', '') is not null then
      raise exception using errcode = '22023', message = 'Nagarsevak must use organization rank 1 with no department or departmental designation';
    end if;
    if v_old is null and exists (
      select 1 from public.staff_profiles
      where role = 'nagarsevak' and not is_main_system_admin
    ) then
      raise exception using errcode = '23505', message = 'A Nagarsevak account already exists';
    end if;
    if pg_catalog.cardinality(coalesce(p_ward_ids, '{}'::uuid[])) = 0
       or exists (
         select 1
         from unnest(coalesce(p_ward_ids, '{}'::uuid[])) as assigned(ward_id)
         where not exists (
           select 1 from public.wards w
           where w.id = assigned.ward_id and w.is_active
         )
       )
       or jsonb_typeof(coalesce(p_permissions, '[]'::jsonb)) <> 'array'
       or pg_catalog.jsonb_array_length(coalesce(p_permissions, '[]'::jsonb)) <> 0 then
      raise exception using errcode = '22023', message = 'Nagarsevak must have active ward assignments and no complaint modification permissions';
    end if;
    v_department_id := null;
    v_designation_id := null;
    v_role := 'nagarsevak';
    p_profile := pg_catalog.jsonb_set(p_profile, '{department_id}', 'null'::jsonb, true);
    p_profile := pg_catalog.jsonb_set(p_profile, '{designation_id}', 'null'::jsonb, true);
    p_profile := pg_catalog.jsonb_set(p_profile, '{designation_mr}', '"नगरसेवक"'::jsonb, true);
    p_profile := pg_catalog.jsonb_set(p_profile, '{designation_en}', '"Nagarsevak"'::jsonb, true);
    p_profile := pg_catalog.jsonb_set(p_profile, '{role}', '"nagarsevak"'::jsonb, true);

    select sp.user_id into v_manager_id
    from public.staff_profiles sp
    where sp.is_main_system_admin
      and sp.role = 'administrator'
      and sp.department_id is null
      and sp.active
      and sp.approved
      and not sp.force_password_change
    limit 2;
    if v_manager_id is null or exists (
      select 1
      from public.staff_profiles sp
      where sp.is_main_system_admin
        and sp.role = 'administrator'
        and sp.department_id is null
        and sp.active
        and sp.approved
        and not sp.force_password_change
        and sp.user_id <> v_manager_id
    ) then
      raise exception using errcode = '23514', message = 'Exactly one active Main System Administrator profile is required for Nagarsevak reporting';
    end if;
    if p_reports_to_user_id is not null and p_reports_to_user_id <> v_manager_id then
      raise exception using errcode = '22023', message = 'Nagarsevak must report directly to the Main System Administrator';
    end if;
  else
    v_department_id := nullif(p_profile ->> 'department_id', '')::uuid;
    v_designation_id := nullif(p_profile ->> 'designation_id', '')::uuid;
    if v_department_id is null or v_hierarchy_level < 2 or v_designation_id is null then
      raise exception using errcode = '22023', message = 'Departmental staff require a department, designation, and hierarchy level of 2 or higher';
    end if;
    select d.department_id, d.name_mr, d.name_en, d.account_role
      into v_designation_department_id, v_designation_name_mr, v_designation_name_en, v_designation_role
    from public.staff_designations d
    where d.id = v_designation_id
      and d.is_active;
    if not found or v_designation_department_id is distinct from v_department_id then
      raise exception using errcode = '22023', message = 'Select an active designation from the selected department';
    end if;
    v_role := case
      when v_designation_role in (
        'department_head',
        'supervising_officer',
        'junior_section_officer',
        'assigned_staff'
      ) then v_designation_role
      when v_old is not null
       and v_old_department_id is not distinct from v_department_id
       and v_old_designation_id is not distinct from v_designation_id
       and (v_old ->> 'role') in (
         'department_head',
         'supervising_officer',
         'junior_section_officer',
         'assigned_staff'
       ) then v_old ->> 'role'
      else 'assigned_staff'
    end;
    p_profile := pg_catalog.jsonb_set(p_profile, '{role}', pg_catalog.to_jsonb(v_role), true);
    p_profile := pg_catalog.jsonb_set(p_profile, '{designation_mr}', pg_catalog.to_jsonb(v_designation_name_mr), true);
    p_profile := pg_catalog.jsonb_set(p_profile, '{designation_en}', pg_catalog.to_jsonb(v_designation_name_en), true);
  end if;

  v_manager_id := case when v_is_nagarsevak then v_manager_id else p_reports_to_user_id end;
  if not v_is_nagarsevak and v_old is null and v_manager_id is null then
    raise exception using errcode = '22023', message = 'New departmental staff must report to an eligible senior officer';
  end if;
  if v_manager_id is not null then
    if v_manager_id = p_staff_user_id then
      raise exception using errcode = '22023', message = 'A staff member cannot be their own reporting officer';
    end if;
    if exists (
      with recursive manager_chain(user_id) as (
        select v_manager_id
        union
        select h.reports_to_user_id
        from public.staff_hierarchy h
        join manager_chain chain on chain.user_id = h.staff_user_id
      )
      select 1 from manager_chain where user_id = p_staff_user_id
    ) then
      raise exception using errcode = '22023', message = 'Reporting relationship would create a cycle';
    end if;
    select manager.department_id,
           manager.hierarchy_level,
           manager.role,
           manager.is_main_system_admin
      into v_manager_department_id,
           v_manager_hierarchy_level,
           v_manager_role,
           v_manager_is_main_admin
    from public.staff_profiles manager
    where manager.user_id = v_manager_id
      and manager.active
      and manager.approved
      and not manager.force_password_change;
    if not found then
      raise exception using errcode = '22023', message = 'Reporting officer must be active and approved';
    end if;
    if v_is_nagarsevak then
      if not v_manager_is_main_admin
         or v_manager_role <> 'administrator'
         or v_manager_department_id is not null then
        raise exception using errcode = '22023', message = 'Nagarsevak must report directly to the Main System Administrator';
      end if;
    elsif v_manager_role = 'nagarsevak' and not v_manager_is_main_admin then
      if v_manager_department_id is not null
         or v_manager_hierarchy_level is null
         or v_manager_hierarchy_level >= v_hierarchy_level then
        raise exception using errcode = '22023', message = 'Nagarsevak must be more senior than the departmental staff member';
      end if;
    elsif v_manager_is_main_admin
       or v_manager_department_id is distinct from v_department_id
       or v_manager_role = 'nagarsevak'
       or v_manager_role not in (
         'department_head',
         'supervising_officer',
         'junior_section_officer',
         'assigned_staff',
         'supervisor',
         'staff'
       )
       or v_manager_hierarchy_level is null
       or v_manager_hierarchy_level >= v_hierarchy_level then
      raise exception using errcode = '22023', message = 'Departmental staff must report to a more senior officer in the same department or to Nagarsevak';
    end if;
  end if;

  perform public.manage_staff_directory(
    p_actor,
    p_action,
    p_staff_user_id,
    p_profile,
    p_ward_ids,
    p_permissions,
    null
  );

  update public.staff_profiles sp
  set department_id = v_department_id,
      designation_id = v_designation_id,
      hierarchy_level = v_hierarchy_level,
      role = v_role,
      designation_mr = case when v_is_nagarsevak then 'नगरसेवक' else v_designation_name_mr end,
      designation_en = case when v_is_nagarsevak then 'Nagarsevak' else v_designation_name_en end,
      updated_at = pg_catalog.now()
  where sp.user_id = p_staff_user_id;

  if v_manager_id is not null then
    insert into public.staff_hierarchy (
      staff_user_id, reports_to_user_id, department_id
    )
    values (
      p_staff_user_id,
      v_manager_id,
      case when v_is_nagarsevak then null else v_department_id end
    )
    on conflict (staff_user_id) do update
    set reports_to_user_id = excluded.reports_to_user_id,
        department_id = excluded.department_id,
        updated_at = pg_catalog.now();
  end if;

  select to_jsonb(sp) into v_new
  from public.staff_profiles sp
  where sp.user_id = p_staff_user_id;

  select al.id into v_audit_id
  from public.admin_audit_logs al
  where al.actor_user_id = p_actor
    and al.action = 'staff.upsert'
    and al.target_type = 'staff_profile'
    and al.target_id = p_staff_user_id::text
  order by al.created_at desc
  limit 1;
  if v_audit_id is not null then
    update public.admin_audit_logs
    set details = pg_catalog.jsonb_set(details, '{after}', v_new, true)
    where id = v_audit_id;
  end if;
  return v_new;
end;
$$;

revoke all on function public.manage_staff_directory_hierarchical(uuid, text, uuid, jsonb, uuid[], jsonb, uuid)
  from public, anon, authenticated;
grant execute on function public.manage_staff_directory_hierarchical(uuid, text, uuid, jsonb, uuid[], jsonb, uuid)
  to service_role;

commit;

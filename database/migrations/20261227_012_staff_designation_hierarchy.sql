-- Configure department-specific designation ranks and account-role mappings.
-- Existing designation rows remain unconfigured until an administrator supplies verified values.
begin;

alter table public.staff_designations
  add column if not exists hierarchy_level integer,
  add column if not exists account_role text;

do $$
begin
  if not exists (
    select 1
    from pg_catalog.pg_constraint
    where conrelid = 'public.staff_designations'::regclass
      and conname = 'staff_designations_hierarchy_configuration_check'
  ) then
    alter table public.staff_designations
      add constraint staff_designations_hierarchy_configuration_check
      check (
        (hierarchy_level is null and account_role is null)
        or (
          hierarchy_level is not null
          and hierarchy_level > 0
          and account_role is not null
          and account_role in (
            'department_head',
            'supervising_officer',
            'junior_section_officer',
            'assigned_staff'
          )
        )
      );
  end if;
end;
$$;

create index if not exists staff_designations_department_hierarchy_idx
  on public.staff_designations (department_id, hierarchy_level)
  where is_active and hierarchy_level is not null;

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
       or (nullif(btrim(p_name_mr), '') is null and nullif(btrim(p_name_en), '') is null)
       or char_length(coalesce(p_name_mr, '')) > 180
       or char_length(coalesce(p_name_en, '')) > 180
       or p_hierarchy_level is null or p_hierarchy_level < 1
       or p_account_role is null
       or p_account_role not in (
         'department_head',
         'supervising_officer',
         'junior_section_officer',
         'assigned_staff'
       ) then
      raise exception using errcode = '22023', message = 'Provide a department, designation, positive hierarchy level, and eligible account role';
    end if;
  end if;

  if p_action = 'update' then
    perform pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtext('staff_hierarchy_reporting')::bigint
    );
  end if;

  if p_action = 'create' then
    insert into public.staff_designations (
      department_id, name_mr, name_en, hierarchy_level, account_role
    )
    values (
      p_department_id,
      nullif(btrim(p_name_mr), ''),
      nullif(btrim(p_name_en), ''),
      p_hierarchy_level,
      p_account_role
    )
    returning id into v_id;
  elsif p_action in ('update', 'set_active') then
    select to_jsonb(d) into v_before
    from public.staff_designations d
    where d.id = p_designation_id
    for update;
    if not found then
      raise exception using errcode = 'P0002', message = 'Staff designation not found';
    end if;

    if p_action = 'update' then
      if (v_before ->> 'department_id')::uuid is distinct from p_department_id
         and exists (
           select 1
           from public.staff_profiles
           where designation_id = p_designation_id
         ) then
        raise exception using errcode = '23514', message = 'A designation linked to staff profiles cannot be moved to another department';
      end if;
      if (v_before ->> 'account_role') is not null
         and (v_before ->> 'account_role') is distinct from p_account_role
         and exists (
           select 1
           from public.staff_profiles
           where designation_id = p_designation_id
         ) then
        raise exception using errcode = '23514', message = 'The account role cannot be changed after staff accounts use this designation';
      end if;

      update public.staff_designations
      set department_id = p_department_id,
          name_mr = nullif(btrim(p_name_mr), ''),
          name_en = nullif(btrim(p_name_en), ''),
          hierarchy_level = p_hierarchy_level,
          account_role = p_account_role
      where id = p_designation_id;

      if exists (
        select 1
        from public.staff_hierarchy h
        join public.staff_profiles subordinate on subordinate.user_id = h.staff_user_id
        join public.staff_profiles manager on manager.user_id = h.reports_to_user_id
        join public.staff_designations subordinate_designation
          on subordinate_designation.id = subordinate.designation_id
        join public.staff_designations manager_designation
          on manager_designation.id = manager.designation_id
        where (
            subordinate.designation_id = p_designation_id
            or manager.designation_id = p_designation_id
          )
          and subordinate_designation.hierarchy_level is not null
          and manager_designation.hierarchy_level is not null
          and manager_designation.hierarchy_level >= subordinate_designation.hierarchy_level
      ) then
        raise exception using errcode = '23514', message = 'The hierarchy level would invalidate an existing reporting relationship';
      end if;
    else
      update public.staff_designations
      set is_active = p_is_active
      where id = p_designation_id;
    end if;
    v_id := p_designation_id;
  else
    raise exception using errcode = '22023', message = 'Unsupported designation management action';
  end if;

  select to_jsonb(d) into v_after
  from public.staff_designations d
  where d.id = v_id;

  if p_action = 'update' then
    update public.staff_profiles
    set designation_mr = nullif(v_after ->> 'name_mr', ''),
        designation_en = nullif(v_after ->> 'name_en', ''),
        updated_at = pg_catalog.now()
    where designation_id = v_id;
  end if;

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
  v_designation_id uuid;
  v_designation_department uuid;
  v_hierarchy_level integer;
  v_account_role text;
  v_manager_level integer;
  v_manager_designation_active boolean;
  v_new jsonb;
  v_audit_id uuid;
  v_department_id uuid;
  v_unchanged_relationship boolean;
begin
  if p_action <> 'upsert' then
    raise exception using errcode = '22023', message = 'Unsupported hierarchical staff management action';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtext('staff_hierarchy_reporting')::bigint
  );

  select to_jsonb(sp), sp.department_id, sp.designation_id
    into v_old, v_old_department_id, v_old_designation_id
  from public.staff_profiles sp
  where sp.user_id = p_staff_user_id;
  select h.reports_to_user_id into v_old_reports_to
  from public.staff_hierarchy h
  where h.staff_user_id = p_staff_user_id;

  v_department_id := nullif(p_profile ->> 'department_id', '')::uuid;
  v_designation_id := nullif(p_profile ->> 'designation_id', '')::uuid;
  if v_designation_id is null then
    v_designation_id := v_old_designation_id;
  end if;

  if v_designation_id is not null then
    select d.department_id, d.hierarchy_level, d.account_role
      into v_designation_department, v_hierarchy_level, v_account_role
    from public.staff_designations d
    where d.id = v_designation_id
      and d.is_active;
    if not found then
      if v_old_designation_id is distinct from v_designation_id
         or v_old_department_id is distinct from v_department_id then
        raise exception using errcode = '22023', message = 'Select an active designation configured for this department';
      end if;
      v_account_role := v_old ->> 'role';
    elsif v_designation_department is distinct from v_department_id then
      raise exception using errcode = '22023', message = 'The designation must belong to the selected department';
    elsif v_hierarchy_level is null or v_hierarchy_level < 1
       or v_account_role not in (
         'department_head',
         'supervising_officer',
         'junior_section_officer',
         'assigned_staff'
       ) then
      if v_old_designation_id is distinct from v_designation_id
         or v_old_department_id is distinct from v_department_id then
        raise exception using errcode = '22023', message = 'Configure the designation hierarchy level and account role before assigning it';
      end if;
      v_account_role := v_old ->> 'role';
      v_hierarchy_level := null;
    end if;
  elsif v_old is not null
     and v_old_designation_id is null
     and v_old_department_id is not distinct from v_department_id
     and (p_profile ->> 'role') is not distinct from (v_old ->> 'role') then
    v_account_role := v_old ->> 'role';
  elsif v_old is null or v_old ->> 'role' <> 'nagarsevak' then
    raise exception using errcode = '22023', message = 'A configured department designation is required for staff accounts';
  else
    v_account_role := 'nagarsevak';
  end if;

  if v_designation_id is not null
     and v_account_role is distinct from (p_profile ->> 'role') then
    raise exception using errcode = '22023', message = 'The submitted account role does not match the configured designation role';
  end if;
  if v_old is not null
     and v_old ->> 'role' = 'nagarsevak'
     and v_designation_id is null
     and (p_profile ->> 'role') <> 'nagarsevak' then
    raise exception using errcode = '22023', message = 'The Nagarsevak account role cannot be changed through staff editing';
  end if;

  p_profile := jsonb_set(p_profile, '{role}', to_jsonb(v_account_role), true);
  if v_designation_id is not null then
    p_profile := jsonb_set(p_profile, '{designation_id}', to_jsonb(v_designation_id::text), true);
  end if;

  v_unchanged_relationship :=
    v_old_reports_to is not distinct from p_reports_to_user_id
    and v_old_designation_id is not distinct from v_designation_id
    and v_old_department_id is not distinct from v_department_id;

  perform public.manage_staff_directory(
    p_actor,
    p_action,
    p_staff_user_id,
    p_profile,
    p_ward_ids,
    p_permissions,
    p_reports_to_user_id
  );

  if v_designation_id is not null
     and v_designation_department is not distinct from v_department_id then
    update public.staff_profiles
    set designation_id = v_designation_id,
        role = v_account_role,
        updated_at = pg_catalog.now()
    where user_id = p_staff_user_id;
  end if;

  if p_reports_to_user_id is not null then
    if p_reports_to_user_id = p_staff_user_id then
      raise exception using errcode = '22023', message = 'A staff member cannot be their own reporting officer';
    end if;
    if not v_unchanged_relationship then
      select subordinate_designation.hierarchy_level,
             manager_designation.hierarchy_level,
             manager_designation.is_active
        into v_hierarchy_level, v_manager_level, v_manager_designation_active
      from public.staff_profiles subordinate
      join public.staff_profiles manager
        on manager.user_id = p_reports_to_user_id
      left join public.staff_designations subordinate_designation
        on subordinate_designation.id = subordinate.designation_id
       and subordinate_designation.department_id = subordinate.department_id
      left join public.staff_designations manager_designation
        on manager_designation.id = manager.designation_id
       and manager_designation.department_id = manager.department_id
      where subordinate.user_id = p_staff_user_id
        and manager.department_id = subordinate.department_id
        and manager.active
        and manager.approved
        and not manager.force_password_change;

      if not found
         or v_hierarchy_level is null
         or v_manager_level is null
         or v_manager_designation_active is distinct from true then
        raise exception using errcode = '22023', message = 'Reporting officer and staff member must have configured designations in the same department';
      end if;
      if v_manager_level >= v_hierarchy_level then
        raise exception using errcode = '22023', message = 'A reporting officer must have a higher hierarchy rank than the staff member';
      end if;
    end if;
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
    set details = jsonb_set(details, '{after}', v_new, true)
    where id = v_audit_id;
  end if;
  return v_new;
end;
$$;

revoke all on function public.manage_staff_designation_hierarchy(uuid, text, uuid, uuid, text, text, boolean, integer, text)
  from public, anon, authenticated;
grant execute on function public.manage_staff_designation_hierarchy(uuid, text, uuid, uuid, text, text, boolean, integer, text)
  to service_role;
revoke all on function public.manage_staff_directory_hierarchical(uuid, text, uuid, jsonb, uuid[], jsonb, uuid)
  from public, anon, authenticated;
grant execute on function public.manage_staff_directory_hierarchical(uuid, text, uuid, jsonb, uuid[], jsonb, uuid)
  to service_role;

commit;

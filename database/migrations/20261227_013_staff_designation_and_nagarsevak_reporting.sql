-- Derive internal staff roles from configured departmental hierarchy ranks and
-- allow the organization-level Nagarsevak relationship without a department.
begin;

alter table public.staff_hierarchy
  alter column department_id drop not null;

create or replace function public.staff_designation_application_role(
  p_department_id uuid,
  p_hierarchy_level integer
)
returns text
language sql
stable
set search_path = ''
as $$
  select case ranked.hierarchy_rank
    when 1 then 'department_head'
    when 2 then 'supervising_officer'
    when 3 then 'junior_section_officer'
    else 'assigned_staff'
  end
  from (
    select levels.hierarchy_level,
           pg_catalog.dense_rank() over (order by levels.hierarchy_level) as hierarchy_rank
    from (
      select distinct d.hierarchy_level
      from public.staff_designations d
      where d.department_id = p_department_id
        and d.is_active
        and d.hierarchy_level is not null
      union
      select p_hierarchy_level
      where p_hierarchy_level is not null
    ) levels
  ) ranked
  where ranked.hierarchy_level = p_hierarchy_level
$$;

update public.staff_designations d
set account_role = public.staff_designation_application_role(
  d.department_id,
  d.hierarchy_level
)
where d.is_active
  and d.hierarchy_level is not null;

revoke all on function public.staff_designation_application_role(uuid, integer)
  from public, anon, authenticated;
grant execute on function public.staff_designation_application_role(uuid, integer)
  to service_role;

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
       or p_hierarchy_level is null
       or p_hierarchy_level < 1 then
      raise exception using errcode = '22023', message = 'Provide a department, both designation names, and a positive hierarchy level';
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
      'assigned_staff'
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
          account_role = 'assigned_staff'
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
  set account_role = public.staff_designation_application_role(
    d.department_id,
    d.hierarchy_level
  )
  where d.department_id = v_department_id
    and d.is_active
    and d.hierarchy_level is not null;

  if p_action in ('update', 'set_active') and exists (
    select 1
    from public.staff_hierarchy h
    join public.staff_profiles subordinate on subordinate.user_id = h.staff_user_id
    join public.staff_profiles manager on manager.user_id = h.reports_to_user_id
    join public.staff_designations subordinate_designation
      on subordinate_designation.id = subordinate.designation_id
     and subordinate_designation.department_id = subordinate.department_id
    join public.staff_designations manager_designation
      on manager_designation.id = manager.designation_id
     and manager_designation.department_id = manager.department_id
    where (
        subordinate.designation_id = v_id
        or manager.designation_id = v_id
      )
      and subordinate.role <> 'nagarsevak'
      and manager.role <> 'nagarsevak'
      and subordinate_designation.hierarchy_level is not null
      and manager_designation.hierarchy_level is not null
      and (
        not manager_designation.is_active
        or manager_designation.hierarchy_level >= subordinate_designation.hierarchy_level
      )
  ) then
    raise exception using errcode = '23514', message = 'The hierarchy configuration would invalidate an existing reporting relationship';
  end if;

  if exists (
    select 1
    from public.staff_hierarchy h
    join public.staff_profiles subordinate on subordinate.user_id = h.staff_user_id
    join public.staff_profiles manager on manager.user_id = h.reports_to_user_id
    join public.staff_designations subordinate_designation
      on subordinate_designation.id = subordinate.designation_id
     and subordinate_designation.department_id = subordinate.department_id
    where manager.role = 'nagarsevak'
      and not manager.is_main_system_admin
      and subordinate.department_id = v_department_id
      and subordinate_designation.hierarchy_level is distinct from (
        select min(top_designation.hierarchy_level)
        from public.staff_designations top_designation
        where top_designation.department_id = v_department_id
          and top_designation.is_active
          and top_designation.hierarchy_level is not null
      )
  ) then
    raise exception using errcode = '23514', message = 'A departmental account reporting to Nagarsevak must retain the department''s highest configured rank';
  end if;

  update public.staff_profiles sp
  set designation_mr = d.name_mr,
      designation_en = d.name_en,
      role = d.account_role,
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
  v_designation_department uuid;
  v_hierarchy_level integer;
  v_account_role text;
  v_manager_department_id uuid;
  v_manager_designation_level integer;
  v_manager_designation_active boolean;
  v_manager_is_nagarsevak boolean;
  v_manager_is_main_administrator boolean;
  v_is_nagarsevak boolean;
  v_preserving_legacy boolean := false;
  v_main_administrator_id uuid;
  v_reports_to_user_id uuid;
  v_base_reports_to_user_id uuid;
  v_effective_designation_id uuid;
  v_new jsonb;
  v_audit_id uuid;
  v_unchanged_relationship boolean;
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

  v_department_id := nullif(p_profile ->> 'department_id', '')::uuid;
  v_designation_id := nullif(p_profile ->> 'designation_id', '')::uuid;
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

  if v_is_nagarsevak then
    if v_department_id is not null or v_designation_id is not null then
      raise exception using errcode = '22023', message = 'Nagarsevak must not have a municipal department or departmental designation';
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
       ) then
      raise exception using errcode = '22023', message = 'Nagarsevak must be assigned one or more active wards';
    end if;
    v_effective_designation_id := null;
    v_designation_department := null;
    v_hierarchy_level := null;
    v_account_role := 'nagarsevak';
    p_profile := pg_catalog.jsonb_set(
      p_profile,
      '{department_id}',
      'null'::jsonb,
      true
    );
    p_profile := pg_catalog.jsonb_set(
      p_profile,
      '{designation_id}',
      'null'::jsonb,
      true
    );
    p_profile := pg_catalog.jsonb_set(p_profile, '{role}', '"nagarsevak"'::jsonb, true);
    p_profile := pg_catalog.jsonb_set(p_profile, '{designation_mr}', '"नगरसेवक"'::jsonb, true);
    p_profile := pg_catalog.jsonb_set(p_profile, '{designation_en}', '"Nagarsevak"'::jsonb, true);
    p_permissions := '[]'::jsonb;

    select sp.user_id into v_main_administrator_id
    from public.staff_profiles sp
    where sp.is_main_system_admin
      and sp.role = 'administrator'
      and sp.department_id is null
      and sp.active
      and sp.approved
      and not sp.force_password_change
    limit 2;
    if v_main_administrator_id is null then
      raise exception using errcode = '23514', message = 'An active Main System Administrator profile is required for Nagarsevak reporting';
    end if;
    if exists (
      select 1 from public.staff_profiles sp
      where sp.is_main_system_admin
        and sp.role = 'administrator'
        and sp.department_id is null
        and sp.active
        and sp.approved
        and not sp.force_password_change
        and sp.user_id <> v_main_administrator_id
    ) then
      raise exception using errcode = '23514', message = 'Exactly one active Main System Administrator profile is required';
    end if;
    if p_reports_to_user_id is not null
       and p_reports_to_user_id <> v_main_administrator_id then
      raise exception using errcode = '22023', message = 'Nagarsevak must report directly to the Main System Administrator';
    end if;
    v_reports_to_user_id := v_main_administrator_id;
  else
    if v_department_id is null then
      raise exception using errcode = '22023', message = 'A department is required for departmental staff';
    end if;
    if v_designation_id is null then
      v_designation_id := v_old_designation_id;
    end if;
    if v_designation_id is not null then
      select d.department_id, d.hierarchy_level
        into v_designation_department, v_hierarchy_level
      from public.staff_designations d
      where d.id = v_designation_id and d.is_active;
      if not found then
        if v_old_designation_id is distinct from v_designation_id
           or v_old_department_id is distinct from v_department_id then
          raise exception using errcode = '22023', message = 'Select an active designation configured for this department';
        end if;
        v_account_role := v_old ->> 'role';
        v_preserving_legacy := true;
      elsif v_designation_department is distinct from v_department_id then
        raise exception using errcode = '22023', message = 'The designation must belong to the selected department';
      elsif v_hierarchy_level is null or v_hierarchy_level < 1 then
        if v_old_designation_id is distinct from v_designation_id
           or v_old_department_id is distinct from v_department_id then
          raise exception using errcode = '22023', message = 'Configure the designation hierarchy level before assigning it';
        end if;
        v_account_role := v_old ->> 'role';
        v_hierarchy_level := null;
        v_preserving_legacy := true;
      else
        v_account_role := public.staff_designation_application_role(
          v_department_id,
          v_hierarchy_level
        );
      end if;
    elsif v_old is not null
       and v_old_designation_id is null
       and v_old_department_id is not distinct from v_department_id then
      v_account_role := v_old ->> 'role';
      v_preserving_legacy := true;
    else
      raise exception using errcode = '22023', message = 'A configured department designation is required for staff accounts';
    end if;

    if v_account_role is null or (not v_preserving_legacy and v_account_role not in (
      'department_head',
      'supervising_officer',
      'junior_section_officer',
      'assigned_staff'
    )) then
      raise exception using errcode = '22023', message = 'The configured designation has no valid server-derived application role';
    end if;
    v_effective_designation_id := v_designation_id;
    p_profile := pg_catalog.jsonb_set(
      p_profile,
      '{role}',
      pg_catalog.to_jsonb(v_account_role),
      true
    );
    p_profile := pg_catalog.jsonb_set(
      p_profile,
      '{designation_id}',
      case
        when v_designation_id is null then 'null'::jsonb
        else pg_catalog.to_jsonb(v_designation_id::text)
      end,
      true
    );
    v_reports_to_user_id := p_reports_to_user_id;
  end if;

  v_unchanged_relationship :=
    v_old_reports_to is not distinct from v_reports_to_user_id
    and v_old_designation_id is not distinct from v_effective_designation_id
    and v_old_department_id is not distinct from v_department_id;

  if v_reports_to_user_id is not null then
    if v_reports_to_user_id = p_staff_user_id then
      raise exception using errcode = '22023', message = 'A staff member cannot be their own reporting officer';
    end if;

    if exists (
      with recursive manager_chain(user_id) as (
        select v_reports_to_user_id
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
           manager.role = 'nagarsevak' and not manager.is_main_system_admin,
           manager.is_main_system_admin and manager.role = 'administrator',
           manager_designation.hierarchy_level,
           manager_designation.is_active
      into v_manager_department_id,
           v_manager_is_nagarsevak,
           v_manager_is_main_administrator,
           v_manager_designation_level,
           v_manager_designation_active
    from public.staff_profiles manager
    left join public.staff_designations manager_designation
      on manager_designation.id = manager.designation_id
     and manager_designation.department_id = manager.department_id
    where manager.user_id = v_reports_to_user_id
      and manager.active
      and manager.approved
      and not manager.force_password_change;

    if not found then
      raise exception using errcode = '22023', message = 'Reporting officer must be active and approved';
    end if;

    if v_is_nagarsevak then
      if not v_manager_is_main_administrator or v_manager_department_id is not null then
        raise exception using errcode = '22023', message = 'Nagarsevak must report directly to the Main System Administrator';
      end if;
    elsif v_manager_is_nagarsevak then
      if v_manager_department_id is not null then
        raise exception using errcode = '22023', message = 'Nagarsevak must remain outside municipal departments';
      end if;
      if not v_unchanged_relationship then
        if v_hierarchy_level is null or not exists (
          select 1
          from public.staff_designations d
          where d.department_id = v_department_id
            and d.is_active
            and d.hierarchy_level = v_hierarchy_level
            and d.hierarchy_level = (
              select min(top_designation.hierarchy_level)
              from public.staff_designations top_designation
              where top_designation.department_id = v_department_id
                and top_designation.is_active
                and top_designation.hierarchy_level is not null
            )
        ) then
          raise exception using errcode = '22023', message = 'Only the department''s highest-ranking designation may report directly to Nagarsevak';
        end if;
      end if;
    elsif v_manager_is_main_administrator
       or v_manager_department_id is distinct from v_department_id then
      raise exception using errcode = '22023', message = 'Departmental staff must report within their department or to Nagarsevak at the top rank';
    elsif not v_unchanged_relationship then
      if v_hierarchy_level is null
         or v_manager_designation_level is null
         or v_manager_designation_active is distinct from true then
        raise exception using errcode = '22023', message = 'Reporting officer and staff member must have configured active designations in the same department';
      end if;
      if v_manager_designation_level >= v_hierarchy_level then
        raise exception using errcode = '22023', message = 'A reporting officer must have a higher hierarchy rank than the staff member';
      end if;
    end if;
  end if;

  v_base_reports_to_user_id := v_reports_to_user_id;
  if v_is_nagarsevak or v_manager_is_nagarsevak or v_manager_is_main_administrator then
    v_base_reports_to_user_id := null;
  end if;

  perform public.manage_staff_directory(
    p_actor,
    p_action,
    p_staff_user_id,
    p_profile,
    p_ward_ids,
    p_permissions,
    v_base_reports_to_user_id
  );

  if v_is_nagarsevak then
    update public.staff_profiles
    set department_id = null,
        designation_id = null,
        role = 'nagarsevak',
        designation_mr = 'नगरसेवक',
        designation_en = 'Nagarsevak',
        updated_at = pg_catalog.now()
    where user_id = p_staff_user_id;
  else
    update public.staff_profiles
    set designation_id = v_effective_designation_id,
        role = v_account_role,
        updated_at = pg_catalog.now()
    where user_id = p_staff_user_id;
  end if;

  if v_reports_to_user_id is not null
     and (v_is_nagarsevak or v_manager_is_nagarsevak or v_manager_is_main_administrator) then
    insert into public.staff_hierarchy (
      staff_user_id, reports_to_user_id, department_id
    )
    values (
      p_staff_user_id,
      v_reports_to_user_id,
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

revoke all on function public.manage_staff_designation_hierarchy(uuid, text, uuid, uuid, text, text, boolean, integer, text)
  from public, anon, authenticated;
grant execute on function public.manage_staff_designation_hierarchy(uuid, text, uuid, uuid, text, text, boolean, integer, text)
  to service_role;
revoke all on function public.manage_staff_directory_hierarchical(uuid, text, uuid, jsonb, uuid[], jsonb, uuid)
  from public, anon, authenticated;
grant execute on function public.manage_staff_directory_hierarchical(uuid, text, uuid, jsonb, uuid[], jsonb, uuid)
  to service_role;

commit;

-- Google Drive files are measured against the user's own Drive quota (checked by the server), not the built-in workspace quota.
create or replace function public.guard_library_file() returns trigger language plpgsql security definer set search_path = public, storage as $$
declare actual bigint; used bigint; q bigint; priv boolean := coalesce(auth.role(), 'service_role') = 'service_role';
begin
  if tg_op = 'INSERT' then
    if not priv then
      new.created_by := auth.uid();
      new.source := 'upload'; new.agent_id := null;
      new.storage_provider := 'supabase'; new.provider_file_id := null;
      if split_part(new.storage_path, '/', 1) <> new.user_id::text then raise exception 'Invalid storage path'; end if;
      select (metadata->>'size')::bigint into actual from storage.objects where bucket_id = 'library' and name = new.storage_path;
      if actual is null then raise exception 'The file has not been uploaded to storage'; end if;
      new.size_bytes := actual;
    end if;
    if new.storage_provider = 'supabase' then
      select quota_bytes into q from public.workspace_quotas where user_id = new.user_id;
      if q is not null then
        select coalesce(sum(size_bytes), 0) into used from public.library_files where user_id = new.user_id and status <> 'deleted' and storage_provider = 'supabase';
        if used + new.size_bytes > q then raise exception 'Workspace storage quota exceeded' using errcode = '53100'; end if;
      end if;
    end if;
  else
    if not priv and (new.user_id <> old.user_id or new.created_by is distinct from old.created_by or new.storage_path <> old.storage_path or new.size_bytes <> old.size_bytes) then
      raise exception 'These file fields cannot be changed';
    end if;
    new.updated_at := now();
  end if;
  return new;
end $$;
revoke execute on function public.guard_library_file() from public, anon, authenticated;

create or replace function public.storage_usage(p_owner uuid) returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.can_act_for(p_owner) then raise exception 'not allowed'; end if;
  return jsonb_build_object(
    'quota_bytes', (select quota_bytes from public.workspace_quotas where user_id = p_owner),
    'used_bytes', (select coalesce(sum(size_bytes), 0) from public.library_files where user_id = p_owner and status <> 'deleted' and storage_provider = 'supabase'),
    'drive_bytes', (select coalesce(sum(size_bytes), 0) from public.library_files where user_id = p_owner and status <> 'deleted' and storage_provider = 'gdrive'),
    'file_count', (select count(*) from public.library_files where user_id = p_owner and status <> 'deleted'),
    'by_provider', coalesce((select jsonb_object_agg(storage_provider, b) from (select storage_provider, coalesce(sum(size_bytes),0) b from public.library_files where user_id = p_owner and status <> 'deleted' group by 1) s), '{}'::jsonb),
    'computed_at', now());
end $$;
revoke all on function public.storage_usage(uuid) from public, anon;
grant execute on function public.storage_usage(uuid) to authenticated;

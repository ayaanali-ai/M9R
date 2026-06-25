-- OathLock authentication foundation. Run after supabase-oathlock-phase1.sql.
-- Auth identities map 1:1 to public.users so existing ownership policies work.

create or replace function public.handle_new_oathlock_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.users (id, auth_user_id, email, name)
  values (
    new.id,
    new.id,
    coalesce(new.email, ''),
    new.raw_user_meta_data ->> 'name'
  )
  on conflict (id) do update
    set auth_user_id = excluded.auth_user_id,
        email = excluded.email;

  insert into public.projects (owner_id, name, slug, description)
  values (new.id, 'Default workspace', 'default', 'Your private OathLock workspace')
  on conflict (owner_id, slug) where deleted_at is null do nothing;
  return new;
end;
$$;

revoke all on function public.handle_new_oathlock_user() from public, anon, authenticated;

drop trigger if exists on_auth_user_created_oathlock on auth.users;
create trigger on_auth_user_created_oathlock
  after insert on auth.users
  for each row execute procedure public.handle_new_oathlock_user();

-- Data API access is explicit; RLS remains the authorization layer.
grant select, update on public.users to authenticated;
grant select, insert, update, delete on public.projects to authenticated;
grant select, insert, update, delete on public.traces to authenticated;
grant select, insert on public.blackbox_reports to authenticated;
grant select, insert, update, delete on public.rules to authenticated;
grant select on public.rule_applications to authenticated;
grant select on public.security_signals to authenticated;

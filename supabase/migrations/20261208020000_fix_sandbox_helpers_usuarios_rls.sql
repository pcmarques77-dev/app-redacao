-- Corrige sandbox RLS (fail-open): helpers passam a SECURITY DEFINER para
-- ler usuarios.oculto_lista_jornalistas mesmo sem policy ampla.
-- Endurece public.usuarios: SELECT autenticado restrito; mutações só service role.

create or replace function public.is_superadmin_email()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select lower(coalesce(auth.jwt() ->> 'email', '')) = 'editor@viva.com.br';
$$;

create or replace function public.usuario_is_oculto(p_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(
    (
      select u.oculto_lista_jornalistas
      from public.usuarios u
      where u.id = p_user_id
    ),
    false
  );
$$;

create or replace function public.can_view_authored_row(p_author_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select
    case
      when p_author_id is null then true
      when not public.usuario_is_oculto(p_author_id) then true
      when public.is_superadmin_email() then true
      when p_author_id = auth.uid() then true
      else false
    end;
$$;

revoke all on function public.is_superadmin_email() from public, anon;
revoke all on function public.usuario_is_oculto(uuid) from public, anon, authenticated;
revoke all on function public.can_view_authored_row(uuid) from public, anon;

-- Oráculo de flag demo: usuario_is_oculto só via can_view_authored_row (DEFINER).
grant execute on function public.is_superadmin_email() to authenticated;
grant execute on function public.can_view_authored_row(uuid) to authenticated;

alter table public.usuarios enable row level security;

drop policy if exists usuarios_select_authenticated on public.usuarios;
drop policy if exists "Permitir tudo para usuarios logados em usuarios" on public.usuarios;
drop policy if exists "usuarios_select_own" on public.usuarios;

-- Própria linha, superadmin, ou perfil não-oculto (listas da redação no cliente).
create policy usuarios_select_authenticated
  on public.usuarios
  for select
  to authenticated
  using (
    id = auth.uid()
    or public.is_superadmin_email()
    or not public.usuario_is_oculto(id)
  );

revoke all on table public.usuarios from anon;
revoke insert, update, delete, truncate on table public.usuarios from authenticated;
grant select on table public.usuarios to authenticated;

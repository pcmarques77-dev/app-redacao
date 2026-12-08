-- Hardening RLS: remove policies públicas abertas; SELECT autenticado com
-- isolamento de autor oculto; mutações só via service role.

create or replace function public.is_superadmin_email()
returns boolean
language sql
stable
security invoker
set search_path = public
as $$
  select lower(coalesce(auth.jwt() ->> 'email', '')) = 'editor@viva.com.br';
$$;

create or replace function public.usuario_is_oculto(p_user_id uuid)
returns boolean
language sql
stable
security invoker
set search_path = public
as $$
  select coalesce(
    (select u.oculto_lista_jornalistas from public.usuarios u where u.id = p_user_id),
    false
  );
$$;

create or replace function public.can_view_authored_row(p_author_id uuid)
returns boolean
language sql
stable
security invoker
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

revoke all on function public.is_superadmin_email() from public;
revoke all on function public.usuario_is_oculto(uuid) from public;
revoke all on function public.can_view_authored_row(uuid) from public;
grant execute on function public.is_superadmin_email() to authenticated;
grant execute on function public.usuario_is_oculto(uuid) to authenticated;
grant execute on function public.can_view_authored_row(uuid) to authenticated;

drop policy if exists "Permitir leitura publica" on public.pautas;
drop policy if exists "Permitir insercao publica" on public.pautas;
drop policy if exists "Permitir atualizacao publica" on public.pautas;
drop policy if exists "Permitir exclusao publica" on public.pautas;
drop policy if exists "Permitir tudo para usuarios logados em pautas" on public.pautas;

create policy pautas_select_authenticated
  on public.pautas
  for select
  to authenticated
  using (public.can_view_authored_row(reporter_id));

revoke all on table public.pautas from anon;
grant select on table public.pautas to authenticated;
revoke insert, update, delete, truncate on table public.pautas from authenticated;

drop policy if exists "Liberar acesso total às escalas" on public.escalas;

create policy escalas_select_authenticated
  on public.escalas
  for select
  to authenticated
  using (
    case
      when lower(coalesce(tipo::text, '')) = 'notas' then (usuario_id = auth.uid())
      else public.can_view_authored_row(usuario_id)
    end
  );

revoke all on table public.escalas from anon;
grant select on table public.escalas to authenticated;
revoke insert, update, delete, truncate on table public.escalas from authenticated;

drop policy if exists "Permitir acesso total ao radar" on public.radar_noticias;

create policy radar_noticias_select_authenticated
  on public.radar_noticias
  for select
  to authenticated
  using (true);

revoke all on table public.radar_noticias from anon;
grant select on table public.radar_noticias to authenticated;
revoke insert, update, delete, truncate on table public.radar_noticias from authenticated;

drop policy if exists "Permitir tudo para usuarios logados em perfis" on public.perfis;

create policy perfis_select_own
  on public.perfis
  for select
  to authenticated
  using (id = auth.uid() or public.is_superadmin_email());

revoke all on table public.perfis from anon;
grant select on table public.perfis to authenticated;
revoke insert, update, delete, truncate on table public.perfis from authenticated;

revoke all on function public.handle_new_user() from public;
revoke all on function public.handle_new_user() from anon;
revoke all on function public.handle_new_user() from authenticated;

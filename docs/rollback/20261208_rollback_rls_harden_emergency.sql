-- EMERGÊNCIA — reverte o hardening de
-- supabase/migrations/20261208010000_harden_rls_pautas_escalas_radar.sql
--
-- Restaura policies amplas (padrão pré-auditoria). NÃO use em rotina.
-- Após estabilizar o incidente, reaplicar a migration de harden.
--
-- Rodar no SQL Editor do Supabase (projeto certo) ou via CLI linked.

-- ---------------------------------------------------------------------------
-- Helper RPCs: permitir execute de novo (signup / legado)
-- ---------------------------------------------------------------------------
grant execute on function public.handle_new_user() to anon, authenticated, public;

-- ---------------------------------------------------------------------------
-- Remover policies restritivas novas
-- ---------------------------------------------------------------------------
drop policy if exists pautas_select_authenticated on public.pautas;
drop policy if exists escalas_select_authenticated on public.escalas;
drop policy if exists radar_noticias_select_authenticated on public.radar_noticias;
drop policy if exists perfis_select_own on public.perfis;

-- ---------------------------------------------------------------------------
-- pautas — acesso amplo (como antes da auditoria)
-- ---------------------------------------------------------------------------
drop policy if exists "Permitir leitura publica" on public.pautas;
drop policy if exists "Permitir insercao publica" on public.pautas;
drop policy if exists "Permitir atualizacao publica" on public.pautas;
drop policy if exists "Permitir exclusao publica" on public.pautas;
drop policy if exists "Permitir tudo para usuarios logados em pautas" on public.pautas;

create policy "Permitir leitura publica"
  on public.pautas for select
  using (true);

create policy "Permitir insercao publica"
  on public.pautas for insert
  with check (true);

create policy "Permitir atualizacao publica"
  on public.pautas for update
  using (true)
  with check (true);

create policy "Permitir exclusao publica"
  on public.pautas for delete
  using (true);

grant select, insert, update, delete on table public.pautas to anon, authenticated;

-- ---------------------------------------------------------------------------
-- escalas
-- ---------------------------------------------------------------------------
drop policy if exists "Liberar acesso total às escalas" on public.escalas;

create policy "Liberar acesso total às escalas"
  on public.escalas
  for all
  using (true)
  with check (true);

grant select, insert, update, delete on table public.escalas to anon, authenticated;

-- ---------------------------------------------------------------------------
-- radar_noticias
-- ---------------------------------------------------------------------------
drop policy if exists "Permitir acesso total ao radar" on public.radar_noticias;

create policy "Permitir acesso total ao radar"
  on public.radar_noticias
  for all
  using (true)
  with check (true);

grant select, insert, update, delete on table public.radar_noticias to anon, authenticated;

-- ---------------------------------------------------------------------------
-- perfis
-- ---------------------------------------------------------------------------
drop policy if exists "Permitir tudo para usuarios logados em perfis" on public.perfis;

create policy "Permitir tudo para usuarios logados em perfis"
  on public.perfis
  for all
  to authenticated
  using (true)
  with check (true);

grant select, insert, update, delete on table public.perfis to authenticated;

-- Helpers de isolamento podem ficar no schema (inofensivos se ninguém os chama).
-- Para remover de vez (opcional):
-- drop function if exists public.can_view_authored_row(uuid);
-- drop function if exists public.usuario_is_oculto(uuid);
-- drop function if exists public.is_superadmin_email();

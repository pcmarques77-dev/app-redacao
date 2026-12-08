-- Flag de conta demo / usuário oculto nas listas operacionais.
-- Já aplicada no remoto; este arquivo espelha o schema no repositório.

alter table public.usuarios
  add column if not exists oculto_lista_jornalistas boolean not null default false;

comment on column public.usuarios.oculto_lista_jornalistas is
  'Conta demo: fora de selects da redação; conteúdo criado só visível ao próprio usuário e ao superadmin.';

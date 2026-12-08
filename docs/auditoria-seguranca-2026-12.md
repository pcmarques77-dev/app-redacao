# Auditoria de segurança — 2026-12-07/08

Registro das remediações aplicadas (fases A–E) e como **reverter por etapa** se a redação reportar regressão.

**Fora de escopo (não foi alterado):** OAuth/IdP; APIs de radar (`/api/ronda-rss`, `/api/trends-seo`, push-snapshot).

**Contexto:** a feature “usuário oculto (demo)” (`oculto_lista_jornalistas`) e o isolamento de sandbox entram nas mesmas mudanças de ACL/RLS. Reverter só “segurança” sem cuidar do flag demo pode deixar estados inconsistentes.

---

## Mapa rápido: sintoma → fase

| Sintoma relatado | Fase mais provável | Ação sugerida |
| --- | --- | --- |
| Pauta/escala some para quem não é autor (ou “não encontrei”) | **A** (RLS) ou filtros de sandbox no app | Ver A; se for só conteúdo de conta demo, é esperado |
| Editor não consegue editar/excluir/mover **agenda** de outro | **B** | Soltar gate em `canManageAgendaEntry` / actions |
| Conta demo não cria usuário / não vê “Criar usuário” | **B** (intencional) | Só reverter se demo precisar criar users de novo |
| Editor não vê usuário demo no Admin | **E** (intencional) | Só superadmin vê ocultos |
| “Esqueci senha” não diz mais “e-mail não cadastrado” | **E** (anti-enumeração) | Esperado; não é bug |
| Muitas tentativas de reset → bloqueio ~15 min | **E** rate limit | Esperado; ou subir limite |
| Logout / sessão “quebra” ao trocar usuário sem limpar cookie | **E** cookie `userId:ts` | Esperado; se cookie antigo só-timestamp, será recriado |
| Embed em iframe deixa de funcionar | **D** `X-Frame-Options: DENY` | Ajustar header |
| Em produção, sessão depende da rede Auth (Supabase) | **D** middleware | Esperado; local com `NODE_ENV=production` também |

---

## Fase A — RLS no banco (crítico)

**Migrations aplicadas (remoto + espelho local):**  
- `supabase/migrations/20261208010000_harden_rls_pautas_escalas_radar.sql`
- `supabase/migrations/20261208020000_fix_sandbox_helpers_usuarios_rls.sql` (follow-up)

### O que mudou

- Removidas policies públicas abertas em `pautas`, `escalas`, `radar_noticias`, `perfis`.
- `authenticated` só **SELECT** (com isolamento de autor oculto via `can_view_authored_row`).
- `anon` sem acesso a essas tabelas.
- Mutações de app continuam via **service role** (server actions).
- `REVOKE EXECUTE` de `handle_new_user` para `anon`/`authenticated`/`public`.
- Helpers: `is_superadmin_email()`, `usuario_is_oculto()`, `can_view_authored_row()`.
- **Follow-up 2026-12-08:** helpers em `SECURITY DEFINER` (evita fail-open do sandbox quando `usuarios` não é legível); `usuario_is_oculto` **não** é executável por `authenticated`; policy `usuarios_select_authenticated` + `REVOKE` de escrita em `usuarios` para `anon`/`authenticated`.

### Como reverter (emergência)

1. Rodar no SQL Editor do Supabase (ou `psql`) o script:  
   [`docs/rollback/20261208_rollback_rls_harden_emergency.sql`](rollback/20261208_rollback_rls_harden_emergency.sql)
2. **Atenção:** isso restaura acesso amplo (padrão pré-auditoria). Use só se a redação ficar bloqueada e não houver tempo de diagnosticar o app.
3. Depois do rollback de emergência, planejar reaplicar a migration `20261208010000_…` assim que o incidente passar.

Não apague a migration do repositório só para “desfazer”: o remoto já foi aplicado. Rollback = SQL inverso explícito.

### Como reaplicar depois

```bash
# no projeto, com CLI autenticada no projeto Supabase correto:
npx supabase db query --linked < supabase/migrations/20261208010000_harden_rls_pautas_escalas_radar.sql
# ou cole o conteúdo da migration no SQL Editor
```

---

## Fase B — ACL no app (agenda, sandbox, criar usuários)

### Arquivos principais

- `src/lib/admin-acl.ts` — `canMutateAsPrivilegedEditor`, `canUserEditOrDeletePauta`, `canManageAgendaEntry` (+ `authorIsOculto` / `ocultoLista`)
- `src/app/actions/pautas.ts` — `canModifyRow` com autor oculto; hard news / delete
- `src/app/actions/escalas.ts` — `saveAgendaAction`, `deleteAgendaAction`, `moveAgendaToDateAction`
- `src/components/PautasDashboard.tsx` — `canDragAgenda` alinhado ao ACL
- `src/app/actions/usuarios.ts`, `src/app/actions/admin.ts` — demo não cria usuários; **só superadmin** cria/marca oculto
- `src/app/admin/AdminUsuariosPageContent.tsx`, `src/app/admin/novo-usuario/page.tsx` — UI esconde/redireciona criar usuário para oculto; toggle oculto só na UI do superadmin

### Comportamento esperado

- Conta **oculto (demo):** mutações só no próprio conteúdo; UI de Editor, sem atalho privilegiado.
- Pauta/escala cujo **autor é oculto:** só o autor ou superadmin mutam.
- Agenda: Editor/superadmin (não demo) ou dono da linha.
- **Só superadmin** cria ou marca `oculto_lista_jornalistas` (Editor não). Conta master não pode ser marcada oculta.

### Como reverter (parcial, sem tocar no banco)

| Problema | Reversão pontual |
| --- | --- |
| Editors não editam agenda de terceiros | Em `canManageAgendaEntry`, voltar a `isEditorRole → true` sem checagem de dono; e/ou remover checks em `saveAgendaAction` / `deleteAgendaAction` / `moveAgendaToDateAction` |
| Demo não consegue editar conteúdo de terceiros (regressão desejada pela feature) | Em `canMutateAsPrivilegedEditor` / `canModifyRow`, ignorar `ocultoLista` e `authorIsOculto` |
| Demo precisa criar usuários de novo | Remover early-return `actor.ocultoLista` em `criarNovoUsuario` / `createUsuariosRowAction` e a condição `!currentUserOculto` no botão Admin |

Preferível **git revert** do commit que introduziu a auditoria (quando existir) a editar à mão.

---

## Fase C — DB Auth / RPC

Incluída na mesma migration da Fase A:

- `REVOKE` em `handle_new_user` para roles de cliente.
- (Orientação, não automatizada): ativar **leaked password protection** no dashboard Auth do Supabase.

### Reverter

Coberto pelo SQL de emergência da Fase A (re-grant de execute em `handle_new_user` se necessário para o fluxo de signup). Só reverta se signup/trigger quebrar.

---

## Fase D — Produção (middleware + headers)

### Middleware (`src/middleware.ts`)

`networkAuthEnabled()` agora é verdadeiro quando:

- `VERCEL=1`, ou
- `NODE_ENV=production`, ou
- `AUTH_MIDDLEWARE_NETWORK=1`

Em produção o JWT **não** é mais aceito só por decode local: chama `getUser()` na rede.

**Reverter:** restaurar a condição antiga só com `VERCEL=1 || AUTH_MIDDLEWARE_NETWORK=1` (dev local sem rede Auth volta ao decode de cookie).

### Headers (`next.config.ts`)

- `X-Frame-Options: DENY`
- `X-Content-Type-Options: nosniff`
- `Referrer-Policy: strict-origin-when-cross-origin`
- `Permissions-Policy: camera=(), microphone=(), geolocation=()`

**Reverter:** esvaziar `headers()` em `next.config.ts` (ou remover entradas) e redeploy. Em dev, reiniciar `npm run dev`.

**Não alterado (decisão):** gates extras nas APIs de radar.

---

## Fase E — Higiene Admin / reset / sessão

### Admin — listagem de ocultos

`listUsuariosTableAction`: só **superadmin** vê linhas com `oculto_lista_jornalistas = true`.

**Reverter:** remover o filtro  
`.filter((row) => actor.isSuperAdmin || !row.oculto_lista_jornalistas)`.

### Reset de senha (`src/app/actions/auth.ts` + `src/app/esqueci-senha/page.tsx`)

- Mensagem genérica (não revela se o e-mail existe).
- Rate limit em memória: 5 tentativas / 15 min por e-mail (por processo Node).

**Reverter mensagem:** voltar a retornar erro “E-mail não cadastrado…” quando `!data`.  
**Reverter rate limit:** remover `allowResetAttempt` / mapa `resetAttempts`.

### Cookie de parede 23h

- Constante: `src/lib/session-constants.ts`
- Formato novo: `<userId>:<timestampMs>` (`encodeSessionStartCookie` / `parseSessionStartCookie`)
- Usado em `src/middleware.ts` e `src/app/api/auth/session-start/route.ts`
- Se o `userId` do cookie ≠ usuário atual → encerra sessão (impede reaproveitar parede apagando só o cookie de auth sem alinhamento).

**Reverter:** gravar de novo só `String(Date.now())` e parse com `/^\d{10,}$/`. Cookies no formato novo deixam de parsear e a parede é recriada no próximo acesso autenticado (geralmente inofensivo).

---

## Ordem recomendada de diagnóstico amanhã

1. Confirmar se o usuário é **conta demo (oculto)** — muita “falha” é regra nova, não bug.
2. Se **ninguém** vê pautas/escalas (não só sandbox): checar policies no Supabase → possível incidente Fase A; considerar SQL de emergência.
3. Se só **agenda** quebra para Editors: Fase B app (deploy revert ou patch em `canManageAgendaEntry`).
4. Se **login/sessão** estranha em produção: Fase D/E (Auth rede + cookie); testar logout/login limpo.
5. Se **iframe** / ferramenta embutida: Fase D headers.

---

## Inventário de arquivos tocados (auditoria + demo no mesmo working tree)

| Área | Paths |
| --- | --- |
| Migration RLS | `supabase/migrations/20261208010000_harden_rls_pautas_escalas_radar.sql` |
| Coluna demo (prévia) | `supabase/migrations/20261117130051_usuarios_oculto_lista_jornalistas.sql` |
| ACL | `src/lib/admin-acl.ts`, `src/lib/usuarios-select.ts` |
| Actions | `src/app/actions/{admin,auth,dashboard,escalas,pautas,usuarios}.ts` |
| UI Admin | `src/app/admin/AdminUsuariosPageContent.tsx`, `src/app/admin/novo-usuario/page.tsx` |
| Sessão | `src/middleware.ts`, `src/lib/session-constants.ts`, `src/app/api/auth/session-start/route.ts` |
| Headers | `next.config.ts` |
| Reset UX | `src/app/esqueci-senha/page.tsx` |
| Calendário / drag | `src/components/PautasDashboard.tsx` |

Há também mudanças de UX (ex.: `TruncatedHoverText`, visão de pautas de todos) no mesmo working tree — **não** fazem parte das fases A–E de hardening; ao reverter commits, separe UX de segurança se possível.

---

## Checklist pós-incidente

- [ ] Anotar quem reportou, horário, e-mail/função, tela
- [ ] Confirmar se era conta `oculto_lista_jornalistas`
- [ ] Se usou SQL de emergência da Fase A: reaplicar hardening no mesmo dia
- [ ] Se reverteu código: abrir issue/todo para reintroduzir o controle com teste

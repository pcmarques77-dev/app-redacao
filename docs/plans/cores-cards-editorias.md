# Plano: Cores dos Cards por Editoria (Estilo A)

Status: **implementado** (2026-12-10).

## Objetivo

Migrar o sistema de cores dos cards de pauta no **Pautas Viva** de *Status* para *Editoria*, adotando o **Estilo A (Faixa lateral de 4px + fundo limpo)** com a **Paleta Vibrante** aprovada no mockup, removendo `"Últimas Notícias"` das opções ativas e reaproveitando o vermelho em **Saúde e Bem Estar**.

## Visual Aprovado

- **Estilo do card (Calendário)**:
  - Fundo claro levemente matizado (`tintBg`), borda neutra `border-slate-200`, **faixa esquerda de `4px`** na cor forte da editoria.
  - Título em alto contraste (`text-slate-900`, `line-clamp-2`) com indicador `⋯` à direita (mantendo clique direito para troca rápida de status e drag-and-drop de prazo).
  - Nome do jornalista (`text-slate-600`).
  - Nome da editoria na cor principal (`accent`).
  - **Selo de status com ponto colorido** (`● Sugerida`, `● Em produção`, `● Pronto`, `● Publicada`).
  - Data do prazo (`tabular-nums text-slate-400`).
- **Demanda Multimídia**:
  - Mantém a cor da editoria na faixa lateral (não sobrescreve mais o card inteiro com lilás `#e8b6ef`).
  - Exibe selo compacto roxo `▶ Multi` (`bg-[#f3e8ff] text-[#6b21a8] border-[#d8b4fe]`) ao lado do selo de status + contorno sutil roxo (`inset 0 0 0 1px rgba(147, 51, 234, 0.35)`).
- **Filtros preservados**:
  - Manter integralmente a barra `controlsLinha` em `src/components/PautasDashboard.tsx`: `Todos os Jornalistas`, `Todas as Editorias` e alternador `Calendário / Lista`.
  - Cards de escala (`Plantão`, `Streamyard`, `Agenda`, `Nota`, `Feriado`, `Férias`) permanecem com suas cores atuais.

### Paleta Vibrante — 7 Editorias Ativas (+ Fallback)

| Editoria | Cor principal (`accent`) | Fundo sutil (`tintBg`) | Pílula (`pillBg` / `pillText` / `pillBorder`) |
| :--- | :--- | :--- | :--- |
| **Carreira e Educação** | `#B45309` (Âmbar) | `#FFFDF5` | `#FEF3C7` / `#92400E` / `#FCD34D` |
| **Cidadania e Direitos** | `#4338CA` (Índigo) | `#F8F9FF` | `#E0E7FF` / `#3730A3` / `#A5B4FC` |
| **Cultura e Lazer** | `#7E22CE` (Roxo) | `#FCFAFF` | `#F3E8FF` / `#6B21A8` / `#D8B4FE` |
| **Dinheiro** | `#047857` (Esmeralda) | `#F5FDF9` | `#D1FAE5` / `#065F46` / `#6EE7B7` |
| **Estilo de Vida** | `#0F766E` (Teal) | `#F4FDFC` | `#CCFBF1` / `#115E59` / `#5EEAD4` |
| **Saúde e Bem Estar** | `#DC2626` (Vermelho) | `#FFF8F8` | `#FEE2E2` / `#991B1B` / `#FCA5A5` |
| **Tecnologia** | `#0284C7` (Azul Ciano) | `#F5FBFF` | `#E0F2FE` / `#075985` / `#7DD3FC` |
| *Fallback (sem editoria / legada)* | `#64748B` (Ardósia) | `#F8FAFC` | `#F1F5F9` / `#475569` / `#CBD5E1` |

### Selos de Status no Card

| Status | Ponto (`dot`) | Fundo (`bg`) | Borda (`border`) | Texto (`text`) |
| :--- | :--- | :--- | :--- | :--- |
| **Sugerida** | `#64748B` | `#F1F5F9` | `#CBD5E1` | `#475569` |
| **Em produção** | `#D97706` | `#FEF3C7` | `#FCD34D` | `#92400E` |
| **Pronto** | `#2563EB` | `#DBEAFE` | `#93C5FD` | `#1E40AF` |
| **Publicada** | `#059669` | `#D1FAE5` | `#6EE7B7` | `#065F46` |

---

## Decisões Confirmadas

1. **Valor padrão de Editoria ao criar nova pauta**: `"Selecione uma editoria"` (campo obrigatório).
2. **Legenda clicável + badges na visão Lista**: incluídos (legenda das 7 editorias sincronizada com o filtro no calendário + pílulas coloridas na visão Lista).
3. **Hard News (`/producao`)**: mantido sem alterações.

---

## Mudanças Previstas por Arquivo

1. **`src/lib/editoria-colors.ts` (novo)**
   - Centralizar tokens das 7 editorias + normalização de chave (sem acentos/case-insensitive) + fallback neutro.
   - Exportar mapa dos selos de status (`Sugerida`, `Em produção`, `Pronto`, `Publicada`) e estilo do selo `▶ Multi`.
2. **`src/lib/pauta-form-options.ts`**
   - Remover `"Últimas Notícias"` de `EDITORIAS` e exportar `DEFAULT_EDITORIA`.
3. **`src/components/AgendaForm.tsx`**, **`src/app/nova-pauta/page.tsx`**, **`src/app/pauta/[id]/page.tsx`** e **`src/app/actions/pautas.ts`**
   - Trocar defaults hardcoded de `"Últimas Notícias"` por `DEFAULT_EDITORIA`.
   - Em `src/app/pauta/[id]/page.tsx`, preservar a editoria já salva no `<select>` caso a pauta legada ainda tenha `"Últimas Notícias"`.
4. **`src/components/PautasDashboard.tsx`**
   - Substituir `statusCalendarChipClass` pelo novo visual **Estilo A (faixa lateral 4px)** com base na editoria da pauta.
   - Exibir pílula de Status + selo `▶ Multi` no card sem perder clique direito (menu de status) nem drag-and-drop.
   - Manter intacta a barra `controlsLinha` (`Todos os Jornalistas`, `Todas as Editorias`, `Calendário / Lista`).
   - (Conforme decisão 2) Adicionar faixa de legenda clicável acima da grade e pílula colorida de editoria na visão **Lista** (mantendo `StatusInlineSelect` colorido por status).
   - Não alterar cards de escala nem `src/components/HardNewsQueue.tsx`.
5. **`src/app/globals.css`**
   - Adicionar suporte a `@media (forced-colors: active)` para bordas dos cards e indicadores de cor.

---

## Checklist de Verificação

- [x] `npm run lint` sem erros.
- [x] `npm run build` sem erros.
- [ ] Conferir as 7 editorias no Calendário junto com `Streamyard`, `Agenda`, `Plantão`, `Nota`, `Feriado` e `Férias`.
- [ ] Validar filtros combinados: `Todos os Jornalistas` + `Todas as Editorias` (+ legenda clicável, se incluída).
- [ ] Validar pauta com `demanda_multimidia = true` (mantém faixa lateral da editoria + selo `▶ Multi`).
- [ ] Validar clique direito para trocar status (atualiza apenas o selo de status, sem mudar a cor da editoria).
- [ ] Validar drag-and-drop entre dias e abertura/edição de pauta legada com `"Últimas Notícias"`.

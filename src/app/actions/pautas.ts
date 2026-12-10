"use server";

import { createClient } from "@supabase/supabase-js";
import { getAdminActor } from "@/app/actions/admin";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { notifyEditorsDemandaMultimidia } from "@/lib/demanda-multimidia-email";
import {
  PAUTA_ACCESS_DENIED,
  coercePautaStatus,
  coerceTiposMultimidia,
  isPautaStatus,
  resolveDemandaMultimidia,
  type CreateHardNewsInput,
  type CreatePautaInput,
  type HardNewsQueueRow,
  type PautaDashboardRow,
  type PautaStatus,
  type UpdatePautaPatch,
} from "@/lib/pautas-shared";
import {
  canMutateAsPrivilegedEditor,
  canUserEditOrDeletePauta,
} from "@/lib/admin-acl";
import {
  dashboardEscalaQueryRange,
  deadlineBoundsForRange,
  defaultDashboardQueryInput,
  type DashboardEscalaQueryInput,
} from "@/lib/escala-query-range";
import {
  canViewerSeeAuthoredContent,
  filterUsuariosForSelects,
  reporterNomeVisivel,
} from "@/lib/usuarios-select";

const UPDATE_KEYS = new Set([
  "titulo_provisorio",
  "fontes",
  "arquivos_urls",
  "editoria",
  "deadline",
  "status",
  "reporter_id",
  "demanda_multimidia",
  "tipos_multimidia",
]);

function getServiceClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url?.trim() || !key?.trim()) return null;
  return createClient(url, key, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
  });
}

/** Editor/superadmin “de verdade” — conta demo nunca muta terceiros. */
function isPrivileged(actor: {
  isSuperAdmin: boolean;
  isEditor: boolean;
  ocultoLista?: boolean;
}): boolean {
  return canMutateAsPrivilegedEditor(actor);
}

/** Acesso a ferramentas de Editor na UI (inclui conta demo com cargo Editor). */
function isEditorTooling(actor: {
  isSuperAdmin: boolean;
  isEditor: boolean;
}): boolean {
  return actor.isSuperAdmin || actor.isEditor;
}

function canModifyRow(
  actor: {
    userId: string;
    email: string;
    funcao: string | null;
    isSuperAdmin: boolean;
    isEditor: boolean;
    ocultoLista?: boolean;
  },
  rowReporterId: string | null,
  authorIsOculto = false
): boolean {
  return canUserEditOrDeletePauta({
    currentUserId: actor.userId,
    currentUserEmail: actor.email,
    currentUserRole: actor.funcao,
    pautaReporterId: rowReporterId,
    ocultoLista: actor.ocultoLista,
    authorIsOculto,
  });
}

async function loadReporterOcultoFlag(
  admin: NonNullable<ReturnType<typeof getServiceClient>>,
  reporterId: string | null
): Promise<boolean> {
  const rid = (reporterId ?? "").trim();
  if (!rid) return false;
  const { data } = await admin
    .from("usuarios")
    .select("oculto_lista_jornalistas")
    .eq("id", rid)
    .maybeSingle();
  return data?.oculto_lista_jornalistas === true;
}

/** Sessão atual + função (para UI de pautas no cliente). */
export async function getPautaSessionAction(): Promise<
  | {
      ok: true;
      userId: string;
      email: string;
      nome: string | null;
      funcao: string | null;
      isSuperAdmin: boolean;
      isEditor: boolean;
      ocultoLista: boolean;
    }
  | { ok: false; error: string }
> {
  const actor = await getAdminActor();
  if (!actor.ok) return { ok: false, error: actor.error };
  return {
    ok: true,
    userId: actor.userId,
    email: actor.email,
    nome: actor.nome,
    funcao: actor.funcao,
    isSuperAdmin: actor.isSuperAdmin,
    isEditor: actor.isEditor,
    ocultoLista: actor.ocultoLista,
  };
}

/**
 * Repórteres para dropdowns. Exige sessão; lê `usuarios` com service role (como o resto
 * do servidor), para não depender de RLS no PostgREST — caso contrário o SELECT podia
 * devolver 0 linhas sem erro.
 */
export type ReporterOptionRow = { id: string; nome: string | null };

export async function listReportersForSessionAction(): Promise<
  | { ok: true; rows: ReporterOptionRow[] }
  | { ok: false; error: string }
> {
  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user?.id) {
    return { ok: false, error: "Sessão inválida. Faça login novamente." };
  }

  const admin = getServiceClient();
  if (!admin) {
    return {
      ok: false,
      error:
        "Configure SUPABASE_SERVICE_ROLE_KEY no servidor para esta operação.",
    };
  }

  const { data, error } = await admin
    .from("usuarios")
    .select("id, nome, email, oculto_lista_jornalistas")
    .order("nome", { ascending: true });

  if (error) {
    return { ok: false, error: error.message };
  }
  return {
    ok: true,
    rows: filterUsuariosForSelects(
      (data ?? []) as (ReporterOptionRow & {
        email?: string | null;
        oculto_lista_jornalistas?: boolean | null;
      })[]
    ).map(({ id, nome }) => ({ id, nome })),
  };
}

export async function listPautasDashboardAction(
  input: DashboardEscalaQueryInput = defaultDashboardQueryInput()
): Promise<
  | { ok: true; rows: PautaDashboardRow[] }
  | { ok: false; error: string }
> {
  const actor = await getAdminActor();
  if (!actor.ok) return { ok: false, error: actor.error };

  const admin = getServiceClient();
  if (!admin) {
    return {
      ok: false,
      error:
        "Configure SUPABASE_SERVICE_ROLE_KEY no servidor para esta operação.",
    };
  }

  const { rangeStart, rangeEnd } = dashboardEscalaQueryRange(input);
  const bounds = deadlineBoundsForRange(rangeStart, rangeEnd);

  const q = admin
    .from("pautas")
    .select(
      `
        id,
        titulo_provisorio,
        editoria,
        deadline,
        status,
        reporter_id,
        demanda_multimidia,
        tipos_multimidia,
        reporter:usuarios!pautas_reporter_id_fkey(nome, email, oculto_lista_jornalistas)
      `
    )
    .eq("hard_news", false)
    .gte("deadline", bounds.gte)
    .lt("deadline", bounds.lt)
    .order("deadline", { ascending: true, nullsFirst: false });

  const { data, error } = await q;
  if (error) return { ok: false, error: error.message };
  const rows = ((data ?? []) as unknown as (PautaDashboardRow & {
    reporter?: {
      nome: string | null;
      email?: string | null;
      oculto_lista_jornalistas?: boolean | null;
    } | null;
  })[])
    .filter((row) =>
      canViewerSeeAuthoredContent({
        viewerUserId: actor.userId,
        viewerIsSuperAdmin: actor.isSuperAdmin,
        authorUserId: row.reporter_id,
        authorIsOculto: row.reporter?.oculto_lista_jornalistas === true,
      })
    )
    .map((row) => {
      const rawStatus =
        typeof row.status === "string" || row.status === null
          ? row.status
          : null;
      const rawDm = (row as { demanda_multimidia?: unknown }).demanda_multimidia;
      const tipos = coerceTiposMultimidia(
        (row as { tipos_multimidia?: unknown }).tipos_multimidia
      );
      return {
        ...row,
        reporter: reporterNomeVisivel(row.reporter),
        status: coercePautaStatus(rawStatus),
        demanda_multimidia: rawDm === true || tipos.length > 0,
        tipos_multimidia: tipos,
      };
    });
  return { ok: true, rows };
}

function todayDeadlineIso(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/** Fila ativa de hard news — só Editor / super admin. */
export async function listHardNewsQueueAction(): Promise<
  | { ok: true; rows: HardNewsQueueRow[] }
  | { ok: false; error: string }
> {
  const actor = await getAdminActor();
  if (!actor.ok) return { ok: false, error: actor.error };
  if (!isEditorTooling(actor)) {
    return { ok: false, error: "Acesso restrito a editores." };
  }

  const admin = getServiceClient();
  if (!admin) {
    return {
      ok: false,
      error:
        "Configure SUPABASE_SERVICE_ROLE_KEY no servidor para esta operação.",
    };
  }

  const { data, error } = await admin
    .from("pautas")
    .select(
      `
        id,
        titulo_provisorio,
        status,
        reporter_id,
        data_criacao,
        reporter:usuarios!pautas_reporter_id_fkey(nome, email, oculto_lista_jornalistas)
      `
    )
    .eq("hard_news", true)
    .in("status", ["Em produção", "Pronto", "Publicada"])
    .order("data_criacao", { ascending: false });

  if (error) return { ok: false, error: error.message };

  const rows = ((data ?? []) as unknown as (HardNewsQueueRow & {
    reporter?: {
      nome: string | null;
      email?: string | null;
      oculto_lista_jornalistas?: boolean | null;
    } | null;
  })[])
    .filter((row) =>
      canViewerSeeAuthoredContent({
        viewerUserId: actor.userId,
        viewerIsSuperAdmin: actor.isSuperAdmin,
        authorUserId: row.reporter_id,
        authorIsOculto: row.reporter?.oculto_lista_jornalistas === true,
      })
    )
    .map((row) => {
      const rawStatus =
        typeof row.status === "string" || row.status === null
          ? row.status
          : null;
      return {
        ...row,
        reporter: reporterNomeVisivel(row.reporter),
        status: coercePautaStatus(rawStatus),
      };
    });

  return { ok: true, rows };
}

/** Cria item de hard news (título + reporter). Só Editor / super admin. */
export async function createHardNewsAction(
  input: CreateHardNewsInput
): Promise<{ ok: true } | { ok: false; error: string }> {
  const actor = await getAdminActor();
  if (!actor.ok) return { ok: false, error: actor.error };
  if (!isEditorTooling(actor)) {
    return { ok: false, error: "Acesso restrito a editores." };
  }

  const admin = getServiceClient();
  if (!admin) {
    return {
      ok: false,
      error:
        "Configure SUPABASE_SERVICE_ROLE_KEY no servidor para esta operação.",
    };
  }

  const titulo = input.titulo_provisorio?.trim() ?? "";
  if (!titulo) return { ok: false, error: "Informe o título." };

  const requested = (input.reporter_id ?? "").trim();
  const reporter_id = actor.ocultoLista ? actor.userId : requested;
  if (!reporter_id) return { ok: false, error: "Selecione um repórter." };
  if (actor.ocultoLista && requested && requested !== actor.userId) {
    return {
      ok: false,
      error: "Conta demo só pode criar hard news em nome próprio.",
    };
  }

  const { error } = await admin.from("pautas").insert({
    titulo_provisorio: titulo,
    fontes: null,
    arquivos_urls: [],
    editoria: "Últimas Notícias",
    deadline: todayDeadlineIso(),
    status: "Em produção",
    reporter_id,
    demanda_multimidia: false,
    hard_news: true,
  });

  if (error) return { ok: false, error: error.message };
  return { ok: true };
}

/** Atualiza status (e opcionalmente reporter) de um item hard news. Só editores. */
export async function updateHardNewsAction(
  id: string,
  patch: { status?: PautaStatus; reporter_id?: string }
): Promise<{ ok: true } | { ok: false; error: string }> {
  const actor = await getAdminActor();
  if (!actor.ok) return { ok: false, error: actor.error };
  if (!isEditorTooling(actor)) {
    return { ok: false, error: "Acesso restrito a editores." };
  }

  const admin = getServiceClient();
  if (!admin) {
    return {
      ok: false,
      error:
        "Configure SUPABASE_SERVICE_ROLE_KEY no servidor para esta operação.",
    };
  }

  const pautaId = id?.trim();
  if (!pautaId) return { ok: false, error: "ID inválido." };

  const { data: existing, error: selErr } = await admin
    .from("pautas")
    .select("id, hard_news, reporter_id")
    .eq("id", pautaId)
    .maybeSingle();

  if (selErr) return { ok: false, error: selErr.message };
  if (!existing) return { ok: false, error: "Item não encontrado." };
  if (existing.hard_news !== true) {
    return { ok: false, error: "Este item não é hard news." };
  }
  const hnAuthorOculto = await loadReporterOcultoFlag(
    admin,
    existing.reporter_id as string | null
  );
  if (
    !canModifyRow(
      actor,
      existing.reporter_id as string | null,
      hnAuthorOculto
    )
  ) {
    return { ok: false, error: PAUTA_ACCESS_DENIED };
  }

  const sanitized: Record<string, unknown> = {};
  if (patch.status !== undefined) {
    const s = String(patch.status).trim();
    if (!isPautaStatus(s)) {
      return { ok: false, error: "Status inválido." };
    }
    sanitized.status = s;
  }
  if (patch.reporter_id !== undefined) {
    const rid = patch.reporter_id.trim();
    if (!rid) return { ok: false, error: "Selecione um repórter." };
    if (actor.ocultoLista && rid !== actor.userId) {
      return {
        ok: false,
        error: "Conta demo não pode reatribuir hard news a outro usuário.",
      };
    }
    sanitized.reporter_id = actor.ocultoLista ? actor.userId : rid;
  }

  if (Object.keys(sanitized).length === 0) {
    return { ok: false, error: "Nada para atualizar." };
  }

  const { error: upErr } = await admin
    .from("pautas")
    .update(sanitized)
    .eq("id", pautaId)
    .eq("hard_news", true);

  if (upErr) return { ok: false, error: upErr.message };
  return { ok: true };
}

/** Remove item da fila de hard news. Só editores. */
export async function deleteHardNewsAction(
  id: string
): Promise<{ ok: true } | { ok: false; error: string }> {
  const actor = await getAdminActor();
  if (!actor.ok) return { ok: false, error: actor.error };
  if (!isEditorTooling(actor)) {
    return { ok: false, error: "Acesso restrito a editores." };
  }

  const admin = getServiceClient();
  if (!admin) {
    return {
      ok: false,
      error:
        "Configure SUPABASE_SERVICE_ROLE_KEY no servidor para esta operação.",
    };
  }

  const pautaId = id?.trim();
  if (!pautaId) return { ok: false, error: "ID inválido." };

  const { data: existing, error: selErr } = await admin
    .from("pautas")
    .select("id, hard_news, reporter_id")
    .eq("id", pautaId)
    .maybeSingle();

  if (selErr) return { ok: false, error: selErr.message };
  if (!existing) return { ok: false, error: "Item não encontrado." };
  if (existing.hard_news !== true) {
    return { ok: false, error: "Este item não é hard news." };
  }
  const delAuthorOculto = await loadReporterOcultoFlag(
    admin,
    existing.reporter_id as string | null
  );
  if (
    !canModifyRow(
      actor,
      existing.reporter_id as string | null,
      delAuthorOculto
    )
  ) {
    return { ok: false, error: PAUTA_ACCESS_DENIED };
  }

  const { error: delErr } = await admin
    .from("pautas")
    .delete()
    .eq("id", pautaId)
    .eq("hard_news", true);

  if (delErr) return { ok: false, error: delErr.message };
  return { ok: true };
}

/** Detalhe de pauta com isolamento de sandbox (usuário oculto). */
export async function getPautaDetailAction(
  id: string
): Promise<
  | {
      ok: true;
      row: {
        titulo_provisorio: string | null;
        fontes: string | null;
        editoria: string | null;
        deadline: string | null;
        reporter_id: string | null;
        status: string | null;
        demanda_multimidia: boolean;
        tipos_multimidia: string[];
      };
    }
  | { ok: false; error: string }
> {
  const actor = await getAdminActor();
  if (!actor.ok) return { ok: false, error: actor.error };

  const admin = getServiceClient();
  if (!admin) {
    return {
      ok: false,
      error:
        "Configure SUPABASE_SERVICE_ROLE_KEY no servidor para esta operação.",
    };
  }

  const pautaId = id?.trim();
  if (!pautaId) return { ok: false, error: "ID da pauta inválido." };

  const { data, error } = await admin
    .from("pautas")
    .select(
      `
        titulo_provisorio,
        fontes,
        editoria,
        deadline,
        reporter_id,
        status,
        demanda_multimidia,
        tipos_multimidia,
        reporter:usuarios!pautas_reporter_id_fkey(oculto_lista_jornalistas)
      `
    )
    .eq("id", pautaId)
    .maybeSingle();

  if (error) return { ok: false, error: error.message };
  if (!data) return { ok: false, error: "Pauta não encontrada." };

  const reporter = (
    data as {
      reporter?: { oculto_lista_jornalistas?: boolean | null } | null;
    }
  ).reporter;
  if (
    !canViewerSeeAuthoredContent({
      viewerUserId: actor.userId,
      viewerIsSuperAdmin: actor.isSuperAdmin,
      authorUserId: (data as { reporter_id?: string | null }).reporter_id,
      authorIsOculto: reporter?.oculto_lista_jornalistas === true,
    })
  ) {
    return { ok: false, error: "Pauta não encontrada." };
  }

  return {
    ok: true,
    row: {
      titulo_provisorio:
        (data as { titulo_provisorio?: string | null }).titulo_provisorio ??
        null,
      fontes: (data as { fontes?: string | null }).fontes ?? null,
      editoria: (data as { editoria?: string | null }).editoria ?? null,
      deadline: (data as { deadline?: string | null }).deadline ?? null,
      reporter_id: (data as { reporter_id?: string | null }).reporter_id ?? null,
      status: (data as { status?: string | null }).status ?? null,
      demanda_multimidia:
        (data as { demanda_multimidia?: boolean | null }).demanda_multimidia ===
        true,
      tipos_multimidia: coerceTiposMultimidia(
        (data as { tipos_multimidia?: unknown }).tipos_multimidia
      ),
    },
  };
}

export async function createPautaAction(
  input: CreatePautaInput
): Promise<{ ok: true } | { ok: false; error: string }> {
  const actor = await getAdminActor();
  if (!actor.ok) return { ok: false, error: actor.error };

  const admin = getServiceClient();
  if (!admin) {
    return {
      ok: false,
      error:
        "Configure SUPABASE_SERVICE_ROLE_KEY no servidor para esta operação.",
    };
  }

  const titulo = input.titulo_provisorio?.trim() ?? "";
  if (!titulo) return { ok: false, error: "Informe o título provisório." };

  const editoria = input.editoria?.trim() ?? "";
  if (!editoria) return { ok: false, error: "Selecione uma editoria." };

  const privileged = isPrivileged(actor);
  const requested = (input.reporter_id ?? "").trim();
  const reporter_id = privileged ? requested : actor.userId;

  if (privileged && !reporter_id) {
    return { ok: false, error: "Selecione um repórter." };
  }

  const arquivos =
    input.arquivos_urls != null && input.arquivos_urls !== undefined
      ? input.arquivos_urls
      : [];

  const statusRaw = (input.status ?? "").trim() || "Sugerida";
  if (!isPautaStatus(statusRaw)) {
    return { ok: false, error: "Status da pauta inválido." };
  }

  const demanda = resolveDemandaMultimidia({
    demanda_multimidia: input.demanda_multimidia,
    tipos_multimidia: input.tipos_multimidia,
  });
  if (!demanda.ok) return demanda;

  const { error } = await admin.from("pautas").insert({
    titulo_provisorio: titulo,
    fontes: input.fontes?.trim() ? input.fontes.trim() : null,
    arquivos_urls: arquivos,
    editoria,
    deadline: input.deadline?.trim() ?? "",
    status: statusRaw,
    reporter_id,
    demanda_multimidia: demanda.demanda_multimidia,
    tipos_multimidia: demanda.tipos_multimidia,
  });

  if (error) return { ok: false, error: error.message };

  if (demanda.demanda_multimidia && !actor.ocultoLista) {
    const { data: repRow } = await admin
      .from("usuarios")
      .select("nome, email")
      .eq("id", reporter_id)
      .maybeSingle();
    const reporterNome =
      reporterNomeVisivel(repRow)?.nome?.trim() || "—";
    await notifyEditorsDemandaMultimidia(admin, {
      titulo: titulo,
      reporterNome,
      formatos: demanda.tipos_multimidia,
    });
  }

  return { ok: true };
}

export async function updatePautaAction(
  id: string,
  patch: UpdatePautaPatch
): Promise<{ ok: true } | { ok: false; error: string }> {
  const actor = await getAdminActor();
  if (!actor.ok) return { ok: false, error: actor.error };

  const admin = getServiceClient();
  if (!admin) {
    return {
      ok: false,
      error:
        "Configure SUPABASE_SERVICE_ROLE_KEY no servidor para esta operação.",
    };
  }

  const pautaId = id?.trim();
  if (!pautaId) return { ok: false, error: "ID da pauta inválido." };

  const { data: existing, error: selErr } = await admin
    .from("pautas")
    .select("reporter_id")
    .eq("id", pautaId)
    .maybeSingle();

  if (selErr) return { ok: false, error: selErr.message };
  if (!existing) return { ok: false, error: "Pauta não encontrada." };

  const authorIsOculto = await loadReporterOcultoFlag(
    admin,
    existing.reporter_id as string | null
  );
  if (!canModifyRow(actor, existing.reporter_id as string | null, authorIsOculto)) {
    return { ok: false, error: PAUTA_ACCESS_DENIED };
  }

  let patchToApply = patch;
  if (patch.editoria !== undefined) {
    const e = String(patch.editoria).trim();
    if (!e) {
      return { ok: false, error: "Selecione uma editoria." };
    }
    patchToApply = { ...patchToApply, editoria: e };
  }
  if (patch.status !== undefined) {
    const s = String(patch.status).trim();
    if (!isPautaStatus(s)) {
      return { ok: false, error: "Status da pauta inválido." };
    }
    patchToApply = { ...patchToApply, status: s };
  }

  if (
    patch.demanda_multimidia !== undefined ||
    patch.tipos_multimidia !== undefined
  ) {
    const demanda = resolveDemandaMultimidia({
      demanda_multimidia: patch.demanda_multimidia,
      tipos_multimidia: patch.tipos_multimidia,
    });
    if (!demanda.ok) return demanda;
    patchToApply = {
      ...patchToApply,
      demanda_multimidia: demanda.demanda_multimidia,
      tipos_multimidia: demanda.tipos_multimidia,
    };
  }

  const sanitized: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(patchToApply)) {
    if (!UPDATE_KEYS.has(k)) continue;
    if (v === undefined) continue;
    if (k === "demanda_multimidia") {
      sanitized[k] = v === true;
      continue;
    }
    if (k === "tipos_multimidia") {
      sanitized[k] = coerceTiposMultimidia(v);
      continue;
    }
    sanitized[k] = v;
  }

  if (Object.keys(sanitized).length === 0) {
    return { ok: false, error: "Nada para atualizar." };
  }

  if (!isPrivileged(actor)) {
    delete sanitized.reporter_id;
    sanitized.reporter_id = (existing.reporter_id as string | null) ?? actor.userId;
  }

  const { error: upErr } = await admin
    .from("pautas")
    .update(sanitized)
    .eq("id", pautaId);

  if (upErr) return { ok: false, error: upErr.message };

  if (sanitized.demanda_multimidia === true && !actor.ocultoLista) {
    const { data: pRow } = await admin
      .from("pautas")
      .select(
        "titulo_provisorio, tipos_multimidia, reporter:usuarios!pautas_reporter_id_fkey(nome, email)"
      )
      .eq("id", pautaId)
      .maybeSingle();

    if (pRow) {
      const titulo = (pRow as { titulo_provisorio?: string | null })
        .titulo_provisorio?.trim() || "Sem título";
      const formatos = coerceTiposMultimidia(
        (pRow as { tipos_multimidia?: unknown }).tipos_multimidia
      );
      const rep = (
        pRow as {
          reporter?: { nome?: string | null; email?: string | null } | null;
        }
      ).reporter;
      const reporterNome = reporterNomeVisivel(rep)?.nome?.trim() || "—";
      await notifyEditorsDemandaMultimidia(admin, {
        titulo,
        reporterNome,
        formatos,
      });
    }
  }

  return { ok: true };
}

export async function deletePautasAction(
  ids: string[]
): Promise<{ ok: true } | { ok: false; error: string }> {
  const actor = await getAdminActor();
  if (!actor.ok) return { ok: false, error: actor.error };

  const admin = getServiceClient();
  if (!admin) {
    return {
      ok: false,
      error:
        "Configure SUPABASE_SERVICE_ROLE_KEY no servidor para esta operação.",
    };
  }

  const cleanIds = [...new Set(ids.map((x) => x.trim()).filter(Boolean))];
  if (cleanIds.length === 0) return { ok: false, error: "Nenhuma pauta selecionada." };

  const { data: rows, error: selErr } = await admin
    .from("pautas")
    .select(
      "id, reporter_id, reporter:usuarios!pautas_reporter_id_fkey(oculto_lista_jornalistas)"
    )
    .in("id", cleanIds);

  if (selErr) return { ok: false, error: selErr.message };

  const found = rows ?? [];
  if (found.length !== cleanIds.length) {
    return { ok: false, error: "Uma ou mais pautas não foram encontradas." };
  }

  for (const row of found) {
    const authorIsOculto =
      (
        row as {
          reporter?: { oculto_lista_jornalistas?: boolean | null } | null;
        }
      ).reporter?.oculto_lista_jornalistas === true;
    if (
      !canModifyRow(actor, row.reporter_id as string | null, authorIsOculto)
    ) {
      return { ok: false, error: PAUTA_ACCESS_DENIED };
    }
  }

  const { error: delErr } = await admin.from("pautas").delete().in("id", cleanIds);
  if (delErr) return { ok: false, error: delErr.message };
  return { ok: true };
}

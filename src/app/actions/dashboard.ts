"use server";

import { createClient } from "@supabase/supabase-js";
import { getAdminActor } from "@/app/actions/admin";
import {
  queryEscalasOverlappingRange,
  type EscalaDashboardRow,
} from "@/app/actions/escalas";
import type { ReporterOptionRow } from "@/app/actions/pautas";
import {
  dashboardEscalaQueryRange,
  deadlineBoundsForRange,
  type DashboardEscalaQueryInput,
} from "@/lib/escala-query-range";
import {
  coercePautaStatus,
  coerceTiposMultimidia,
  type PautaDashboardRow,
} from "@/lib/pautas-shared";
import {
  canViewerSeeAuthoredContent,
  filterUsuariosForSelects,
  reporterNomeVisivel,
} from "@/lib/usuarios-select";

function getServiceClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url?.trim() || !key?.trim()) return null;
  return createClient(url, key, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
}

export type LoadDashboardInput = DashboardEscalaQueryInput;

export type PautasListSortColumn =
  | "reporter"
  | "titulo"
  | "editoria"
  | "prazo"
  | "status";

export type PautasListQuery = {
  offset: number;
  limit: number;
  sortColumn: PautasListSortColumn;
  sortDirection: "asc" | "desc";
  filtroReporter: string;
  filtroEditoria: string;
};

/** Dados da home já resolvidos no servidor, no mesmo request do cabeçalho. */
export type DashboardInitialData = {
  session: LoadDashboardSession;
  pautas: PautaDashboardRow[];
  escalas: EscalaDashboardRow[];
  reporters: ReporterOptionRow[];
  query: LoadDashboardInput;
};

const PAUTA_DASHBOARD_SELECT = `
          id,
          titulo_provisorio,
          editoria,
          deadline,
          status,
          reporter_id,
          demanda_multimidia,
          tipos_multimidia,
          reporter:usuarios!pautas_reporter_id_fkey(nome, email, oculto_lista_jornalistas)
        `;

const PAUTA_DASHBOARD_SELECT_INNER = `
          id,
          titulo_provisorio,
          editoria,
          deadline,
          status,
          reporter_id,
          demanda_multimidia,
          tipos_multimidia,
          reporter:usuarios!pautas_reporter_id_fkey!inner(nome, email, oculto_lista_jornalistas)
        `;

function mapDashboardPautas(
  data: unknown,
  viewer?: { userId: string; isSuperAdmin: boolean }
): PautaDashboardRow[] {
  return (
    (data ?? []) as (PautaDashboardRow & {
      reporter?: {
        nome: string | null;
        email?: string | null;
        oculto_lista_jornalistas?: boolean | null;
      } | null;
    })[]
  )
    .filter((row) =>
      viewer
        ? canViewerSeeAuthoredContent({
            viewerUserId: viewer.userId,
            viewerIsSuperAdmin: viewer.isSuperAdmin,
            authorUserId: row.reporter_id,
            authorIsOculto: row.reporter?.oculto_lista_jornalistas === true,
          })
        : true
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
}

export type LoadDashboardSession = {
  userId: string;
  email: string;
  nome: string | null;
  funcao: string | null;
  isSuperAdmin: boolean;
  isEditor: boolean;
  ocultoLista: boolean;
};

/**
 * Carrega sessão, pautas, escalas (intervalo do calendário) e repórteres em uma
 * única ida ao servidor — um `getAdminActor()` e queries em paralelo.
 */
export async function loadDashboardAction(
  input: LoadDashboardInput
): Promise<
  | {
      ok: true;
      session: LoadDashboardSession;
      pautas: PautaDashboardRow[];
      escalas: EscalaDashboardRow[];
      reporters: ReporterOptionRow[];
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

  const { rangeStart, rangeEnd } = dashboardEscalaQueryRange(input);
  const bounds = deadlineBoundsForRange(rangeStart, rangeEnd);

  // Leitura compartilhada da redação; sandbox de usuários ocultos filtrado em mapDashboardPautas.
  const pautasQuery = admin
    .from("pautas")
    .select(PAUTA_DASHBOARD_SELECT)
    .eq("hard_news", false)
    .gte("deadline", bounds.gte)
    .lt("deadline", bounds.lt)
    .order("deadline", { ascending: true, nullsFirst: false });

  const viewer = {
    userId: actor.userId,
    isSuperAdmin: actor.isSuperAdmin,
  };

  const [pautasResult, escalasResult, reportersResult] = await Promise.all([
    pautasQuery,
    queryEscalasOverlappingRange(admin, rangeStart, rangeEnd, viewer),
    admin
      .from("usuarios")
      .select("id, nome, email, oculto_lista_jornalistas")
      .order("nome", { ascending: true }),
  ]);

  if (pautasResult.error) {
    return { ok: false, error: pautasResult.error.message };
  }
  if (!escalasResult.ok) {
    return { ok: false, error: escalasResult.error };
  }
  if (reportersResult.error) {
    return { ok: false, error: reportersResult.error.message };
  }

  return {
    ok: true,
    session: {
      userId: actor.userId,
      email: actor.email,
      nome: actor.nome,
      funcao: actor.funcao,
      isSuperAdmin: actor.isSuperAdmin,
      isEditor: actor.isEditor,
      ocultoLista: actor.ocultoLista,
    },
    pautas: mapDashboardPautas(pautasResult.data, viewer),
    escalas: escalasResult.rows,
    reporters: filterUsuariosForSelects(
      (reportersResult.data ?? []) as (ReporterOptionRow & {
        email?: string | null;
        oculto_lista_jornalistas?: boolean | null;
      })[]
    ).map(({ id, nome }) => ({ id, nome })),
  };
}

/**
 * Página da vista de lista (histórico inteiro, com filtro e ordenação).
 * O calendário usa `loadDashboardAction`, limitado ao intervalo visível.
 */
export async function listPautasPageAction(
  input: PautasListQuery
): Promise<
  | { ok: true; rows: PautaDashboardRow[]; total: number }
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

  const limit = Math.min(100, Math.max(1, Math.floor(input.limit)));
  const offset = Math.max(0, Math.floor(input.offset));
  const filtroReporter = input.filtroReporter.trim();
  const filtroEditoria = input.filtroEditoria.trim();
  const filterReporter =
    filtroReporter.length > 0 && filtroReporter !== "Todos";
  const filterEditoria =
    filtroEditoria.length > 0 && filtroEditoria !== "Todos";
  const ascending = input.sortDirection !== "desc";
  const viewer = {
    userId: actor.userId,
    isSuperAdmin: actor.isSuperAdmin,
  };

  let q = admin
    .from("pautas")
    .select(
      filterReporter ? PAUTA_DASHBOARD_SELECT_INNER : PAUTA_DASHBOARD_SELECT,
      { count: "exact" }
    )
    .eq("hard_news", false);

  if (filterEditoria) {
    q = q.eq("editoria", filtroEditoria);
  }
  if (filterReporter) {
    q = q.eq("reporter.nome", filtroReporter);
  }

  if (input.sortColumn === "reporter") {
    q = q.order("nome", {
      referencedTable: "usuarios",
      ascending,
      nullsFirst: false,
    });
  } else if (input.sortColumn === "titulo") {
    q = q.order("titulo_provisorio", { ascending, nullsFirst: false });
  } else if (input.sortColumn === "editoria") {
    q = q.order("editoria", { ascending, nullsFirst: false });
  } else if (input.sortColumn === "status") {
    q = q.order("status", { ascending, nullsFirst: false });
  } else {
    q = q.order("deadline", { ascending, nullsFirst: false });
  }

  const { data, error, count } = await q
    .order("id", { ascending: true })
    .range(offset, offset + limit - 1);

  if (error) return { ok: false, error: error.message };

  const rows = mapDashboardPautas(data, viewer);
  return { ok: true, rows, total: count ?? rows.length };
}

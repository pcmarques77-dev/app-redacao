"use client";

import Link from "next/link";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type FormEvent,
  type MouseEvent,
  type ReactNode,
} from "react";
import {
  hasPrivilegedEditorAccess,
  canManageAgendaEntry,
  canManageNotaPessoal,
  canManageStreamyardEntry,
  canUserEditOrDeletePauta,
} from "@/lib/admin-acl";
import { isAgendaTipo, isNotasTipo, isStreamyardTipo } from "@/lib/escala-constants";
import {
  listPautasPageAction,
  loadDashboardAction,
  type DashboardInitialData,
  type LoadDashboardInput,
} from "@/app/actions/dashboard";
import {
  moveAgendaToDateAction,
  moveNotaToDateAction,
  moveStreamyardToDateAction,
} from "@/app/actions/escalas";
import {
  createPautaAction,
  deletePautasAction,
  getPautaDetailAction,
  listReportersForSessionAction,
  updatePautaAction,
} from "@/app/actions/pautas";
import {
  applyCalendarPautaChange,
  applyEscalaChange,
  applyListPautaChange,
  asRowChange,
} from "@/lib/dashboard-realtime";
import {
  PAUTA_ACCESS_DENIED,
  coercePautaStatus,
  type PautaStatus,
  type TipoMultimidia,
} from "@/lib/pautas-shared";
import {
  deadlineTimeOfDayMinutes,
  formatDeadlinePtBR,
  parseDeadlineToYmd,
} from "@/lib/deadline-date";
import {
  EDITORIA_OPTIONS,
  EDITORIA_PLACEHOLDER,
  STATUS_OPTIONS,
} from "@/lib/pauta-form-options";
import {
  getEditoriaColorTheme,
  getStatusBadgeStyle,
  MULTIMIDIA_BADGE_STYLE,
} from "@/lib/editoria-colors";
import {
  EscalaForm,
  type EscalaInitialValues,
} from "@/components/EscalaForm";
import {
  NotasForm,
  type NotasInitialValues,
} from "@/components/NotasForm";
import {
  AgendaForm,
  type AgendaInitialValues,
} from "@/components/AgendaForm";
import {
  StreamyardForm,
  type StreamyardInitialValues,
} from "@/components/StreamyardForm";
import { PlannerMonthPicker } from "@/components/PlannerMonthPicker";
import { MultimidiaField } from "@/components/MultimidiaField";
import { PautasAppHeader, type PautasHeaderSession } from "@/components/PautasAppHeader";
import { TruncatedHoverText } from "@/components/TruncatedHoverText";
import {
  DASHBOARD_CAL_STORAGE_KEY,
  PAUTAS_DASHBOARD_HOME_EVENT,
} from "@/lib/dashboard-home";
import {
  DASHBOARD_HORIZON_DAYS,
  PAUTAS_LIST_PAGE_SIZE,
  dashboardEscalaQueryRange,
  sameDashboardQuery,
} from "@/lib/escala-query-range";
import {
  efemerideCalendarChipClass,
  efemerideEmoji,
  efemerideScopeEmoji,
  getEfemeridesForDay,
} from "@/lib/br-efemerides";
import {
  createBrowserClient,
  ensureSupabaseAuthReady,
} from "@/lib/supabase/client";

type ModalReporterOption = {
  id: string;
  nome: string | null;
};

type SortColumn =
  | "reporter"
  | "titulo"
  | "editoria"
  | "prazo"
  | "status";
type SortDirection = "asc" | "desc";

type PautaRow = {
  id: string;
  titulo_provisorio: string | null;
  editoria: string | null;
  deadline: string | null;
  status: PautaStatus;
  reporter_id: string | null;
  reporter: { nome: string | null } | null;
  demanda_multimidia: boolean;
  tipos_multimidia: TipoMultimidia[];
};

type EscalaRow = {
  id: string;
  tipo: string | null;
  usuario_id: string | null;
  data_inicio: string | null;
  data_fim: string | null;
  coordenador: string | null;
  horario: string | null;
  usuarios: { nome: string | null } | null;
};

function escalaUsuarioNome(e: EscalaRow): string {
  return e.usuarios?.nome?.trim() || "—";
}

function agendaTitulo(e: EscalaRow): string {
  return e.coordenador?.trim() || "Sem título";
}

function agendaEditoria(e: EscalaRow): string {
  return e.horario?.trim() || "—";
}

function normalizeEscalaTipo(t: string | null): string {
  return (t ?? "")
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{M}/gu, "");
}

function isPlantaoTipo(t: string | null): boolean {
  return normalizeEscalaTipo(t) === "plantao";
}

function isFeriasTipo(t: string | null): boolean {
  return normalizeEscalaTipo(t) === "ferias";
}

function isFeriadoTipo(t: string | null): boolean {
  const n = normalizeEscalaTipo(t);
  return n === "feriado" || n === "coordenacao";
}

function dayYmdInFeriasRange(
  dayYmd: string,
  start: string | null,
  end: string | null
): boolean {
  const a = start?.trim() ?? "";
  const b = end?.trim() ?? "";
  if (!a || !b) return false;
  return dayYmd >= a && dayYmd <= b;
}

/** Início do plantão em minutos (0–1439), alinhado ao formato salvo em `escalas.horario`. */
function plantaoHorarioStartMinutes(
  horario: string | null | undefined
): number | null {
  const raw = horario?.trim();
  if (!raw) return null;
  const firstPart = raw.split(/\s*[–—-]\s*/)[0]?.trim() ?? raw;
  const br = firstPart.match(/^(\d{1,2})h(?:(\d{2}))?$/i);
  if (br) {
    const h = parseInt(br[1] ?? "0", 10);
    const m = br[2] ? parseInt(br[2], 10) : 0;
    if (h > 23 || m > 59) return null;
    return h * 60 + m;
  }
  const iso = firstPart.match(/^(\d{1,2}):(\d{2})$/);
  if (iso) {
    const h = parseInt(iso[1] ?? "0", 10);
    const m = parseInt(iso[2] ?? "0", 10);
    if (h > 23 || m > 59) return null;
    return h * 60 + m;
  }
  return null;
}

function reporterNome(p: PautaRow): string {
  return p.reporter?.nome?.trim() || "—";
}

function withPautaPatch(
  rows: PautaRow[],
  ids: Set<string>,
  patch: (row: PautaRow) => PautaRow
): PautaRow[] {
  let changed = false;
  const next = rows.map((row) => {
    if (!ids.has(row.id)) return row;
    changed = true;
    return patch(row);
  });
  return changed ? next : rows;
}

function normalizeStatus(s: string | null): string {
  return (s ?? "").trim().toLowerCase().normalize("NFD").replace(/\p{M}/gu, "");
}

function compareText(a: string | null | undefined, b: string | null | undefined): number {
  const sa = (a ?? "").trim();
  const sb = (b ?? "").trim();
  return sa.localeCompare(sb, "pt-BR", { sensitivity: "base", numeric: true });
}

function SortColumnHeader({
  column,
  label,
  sortColumn,
  sortDirection,
  onSort,
  thClassName = "",
}: {
  column: SortColumn;
  label: string;
  sortColumn: SortColumn;
  sortDirection: SortDirection;
  onSort: (c: SortColumn) => void;
  thClassName?: string;
}) {
  const active = sortColumn === column;
  return (
    <th
      scope="col"
      aria-sort={
        active
          ? sortDirection === "asc"
            ? "ascending"
            : "descending"
          : "none"
      }
      className={`px-4 py-2 sm:px-6 ${thClassName}`.trim()}
    >
      <button
        type="button"
        onClick={() => onSort(column)}
        aria-label={
          active
            ? `Ordenado por ${label} (${sortDirection === "asc" ? "crescente" : "decrescente"}). Clique para inverter.`
            : `Ordenar por ${label}`
        }
        className="flex w-full min-w-0 cursor-pointer items-center gap-1.5 rounded-md px-0 py-1 text-left font-semibold text-slate-700 transition-colors hover:bg-slate-200/80 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-400"
      >
        <span className="min-w-0 flex-1 truncate">{label}</span>
        {active && (
          <span
            className="shrink-0 text-base leading-none text-slate-500 tabular-nums"
            aria-hidden
          >
            {sortDirection === "asc" ? "↑" : "↓"}
          </span>
        )}
      </button>
    </th>
  );
}

/** Índice 0 = Segunda … 6 = Domingo (rótulos com semana começando na Segunda). */
function weekdayIndexMondayFirst(d: Date): number {
  return (d.getDay() + 6) % 7;
}

/** Segunda-feira (00:00 local) da semana que contém `from` (semana seg–dom). */
function startOfWeekMonday(from: Date): Date {
  const d = new Date(from.getFullYear(), from.getMonth(), from.getDate());
  d.setDate(d.getDate() - weekdayIndexMondayFirst(d));
  return d;
}

function addDaysLocal(from: Date, delta: number): Date {
  const d = new Date(from.getFullYear(), from.getMonth(), from.getDate());
  d.setDate(d.getDate() + delta);
  return d;
}

function dateToYmd(d: Date): string {
  const y = d.getFullYear();
  const m = d.getMonth() + 1;
  const day = d.getDate();
  return `${y}-${String(m).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/** Meses em 3 letras para rótulos do calendário (dias fora do mês do título). */
const CAL_MONTH_ABBR_PT = [
  "jan",
  "fev",
  "mar",
  "abr",
  "mai",
  "jun",
  "jul",
  "ago",
  "set",
  "out",
  "nov",
  "dez",
] as const;

/** Formato `DD/mês` (ex.: 27/abr) a partir de `YYYY-MM-DD`. */
function calendarOutsideMonthDayLabel(ymd: string): string {
  const parts = ymd.split("-");
  if (parts.length !== 3) return "";
  const m = Number(parts[1]);
  const d = Number(parts[2]);
  if (!Number.isFinite(m) || m < 1 || m > 12 || !Number.isFinite(d)) return "";
  const abbr = CAL_MONTH_ABBR_PT[m - 1];
  return `${String(d).padStart(2, "0")}/${abbr}`;
}

type DashboardCalStored = {
  monthMs: number;
  horizonStartMs: number;
  archive: boolean;
  viewMode: "lista" | "calendario";
};

function readDashboardCalFromStorage(): DashboardCalStored | null {
  if (typeof window === "undefined") return null;
  try {
    return parseDashboardCalStored(
      sessionStorage.getItem(DASHBOARD_CAL_STORAGE_KEY)
    );
  } catch {
    return null;
  }
}

function parseDashboardCalStored(raw: string | null): DashboardCalStored | null {
  if (!raw?.trim()) return null;
  try {
    const p = JSON.parse(raw) as Partial<DashboardCalStored>;
    if (typeof p.monthMs !== "number" || typeof p.horizonStartMs !== "number") {
      return null;
    }
    if (p.viewMode !== "lista" && p.viewMode !== "calendario") return null;
    if (typeof p.archive !== "boolean") return null;
    if (Number.isNaN(new Date(p.monthMs).getTime())) return null;
    if (Number.isNaN(new Date(p.horizonStartMs).getTime())) return null;
    return p as DashboardCalStored;
  } catch {
    return null;
  }
}

function formatHorizonRangeTitle(horizonStart: Date): string {
  const end = addDaysLocal(horizonStart, DASHBOARD_HORIZON_DAYS - 1);
  const fmt = (d: Date) =>
    `${String(d.getDate()).padStart(2, "0")}/${String(d.getMonth() + 1).padStart(2, "0")}`;
  if (horizonStart.getFullYear() !== end.getFullYear()) {
    return `${fmt(horizonStart)}/${horizonStart.getFullYear()} – ${fmt(end)}/${end.getFullYear()}`;
  }
  return `${fmt(horizonStart)} – ${fmt(end)}`;
}

function EditoriaBadge({ editoria }: { editoria: string | null | undefined }) {
  const label = editoria?.trim();
  if (!label) {
    return <span className="text-slate-400">—</span>;
  }
  const theme = getEditoriaColorTheme(label);
  return (
    <span
      className="inline-flex max-w-full items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-semibold"
      style={{
        backgroundColor: theme.pillBg,
        borderColor: theme.pillBorder,
        color: theme.pillText,
      }}
    >
      <span
        className="pauta-color-dot h-2 w-2 shrink-0 rounded-full"
        style={{ backgroundColor: theme.accent }}
        aria-hidden
      />
      <span className="truncate">{label}</span>
    </span>
  );
}

function MultimidiaChip() {
  return (
    <span
      className="inline-flex shrink-0 items-center gap-0.5 rounded border px-1.5 py-[1px] text-[10px] font-semibold leading-tight"
      style={{
        backgroundColor: MULTIMIDIA_BADGE_STYLE.bg,
        borderColor: MULTIMIDIA_BADGE_STYLE.border,
        color: MULTIMIDIA_BADGE_STYLE.text,
      }}
      title="Possui demanda Multimídia"
    >
      ▶ Multi
    </span>
  );
}

function StatusCardPill({ status }: { status: PautaStatus }) {
  const st = getStatusBadgeStyle(status);
  return (
    <span
      className="inline-flex items-center gap-1 rounded-full border px-1.5 py-[1px] text-[10px] font-medium leading-tight"
      style={{
        backgroundColor: st.bg,
        borderColor: st.border,
        color: st.text,
      }}
    >
      <span
        className="pauta-color-dot inline-block h-1.5 w-1.5 shrink-0 rounded-full"
        style={{ backgroundColor: st.dot }}
        aria-hidden
      />
      <span>{status}</span>
    </span>
  );
}

function statusContextOptionClass(status: PautaStatus, active: boolean): string {
  const n = normalizeStatus(status);
  const base =
    "block w-full rounded px-2 py-1.5 text-left text-sm transition-colors";
  if (n === "sugerida") {
    return `${base} ${
      active
        ? "bg-slate-200 font-semibold text-slate-900"
        : "bg-slate-50 text-slate-700 hover:bg-slate-100"
    }`;
  }
  if (n === "em producao") {
    return `${base} ${
      active
        ? "bg-amber-200 font-semibold text-amber-900"
        : "bg-amber-50 text-amber-800 hover:bg-amber-100"
    }`;
  }
  if (n === "pronto") {
    return `${base} ${
      active
        ? "bg-blue-200 font-semibold text-blue-900"
        : "bg-blue-50 text-blue-800 hover:bg-blue-100"
    }`;
  }
  if (n === "publicada") {
    return `${base} ${
      active
        ? "bg-emerald-200 font-semibold text-emerald-900"
        : "bg-emerald-50 text-emerald-800 hover:bg-emerald-100"
    }`;
  }
  return `${base} ${active ? "bg-slate-100 font-semibold text-slate-900" : "text-slate-700 hover:bg-slate-50"}`;
}

function PautasCalendar({
  monthAnchor,
  horizonStart,
  archive,
  onPrevMonth,
  onNextMonth,
  onCommitMonth,
  onPrevHorizon,
  onNextHorizon,
  onToday,
  pautasPorDia,
  escalas,
  onDropDeadline,
  onDropStreamyard,
  onDropNota,
  onDropAgenda,
  controlsContent,
  legendContent,
  onDayClick,
  onEscalaCardClick,
  onPautaChipClick,
  onPautaStatusChange,
  canManageDeadlineForPauta,
  canDragStreamyard,
  canDragNota,
  canDragAgenda,
}: {
  monthAnchor: Date;
  horizonStart: Date;
  archive: boolean;
  onPrevMonth: () => void;
  onNextMonth: () => void;
  onCommitMonth: (year: number, monthIndex: number) => void;
  onPrevHorizon: () => void;
  onNextHorizon: () => void;
  onToday: () => void;
  pautasPorDia: Map<string, PautaRow[]>;
  escalas: EscalaRow[];
  onDropDeadline: (pautaId: string, targetDayYmd: string) => void | Promise<void>;
  onDropStreamyard?: (
    escalaId: string,
    targetDayYmd: string
  ) => void | Promise<void>;
  onDropNota?: (
    escalaId: string,
    targetDayYmd: string
  ) => void | Promise<void>;
  onDropAgenda?: (
    escalaId: string,
    targetDayYmd: string
  ) => void | Promise<void>;
  controlsContent?: ReactNode;
  legendContent?: ReactNode;
  onDayClick?: (dayYmd: string) => void;
  onEscalaCardClick?: (escala: EscalaRow, dayYmd: string) => void;
  onPautaChipClick?: (p: PautaRow) => void;
  onPautaStatusChange?: (pautaId: string, status: PautaStatus) => void | Promise<void>;
  canManageDeadlineForPauta?: (p: PautaRow) => boolean;
  canDragStreamyard?: (e: EscalaRow) => boolean;
  canDragNota?: (e: EscalaRow) => boolean;
  canDragAgenda?: (e: EscalaRow) => boolean;
}) {
  const year = monthAnchor.getFullYear();
  const month = monthAnchor.getMonth();
  const first = new Date(year, month, 1);
  const startPad = weekdayIndexMondayFirst(first);
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const weekLabels = ["Seg", "Ter", "Qua", "Qui", "Sex", "Sáb", "Dom"];
  const rolling = !archive;

  const cells: { day: number; key: string; outsideMonth: boolean }[] = [];
  if (rolling) {
    for (let i = 0; i < DASHBOARD_HORIZON_DAYS; i++) {
      const cellDate = addDaysLocal(horizonStart, i);
      cells.push({
        day: cellDate.getDate(),
        key: dateToYmd(cellDate),
        outsideMonth: false,
      });
    }
  } else {
    for (let i = 0; i < startPad; i++) {
      const cellDate = addDaysLocal(first, -(startPad - i));
      cells.push({
        day: cellDate.getDate(),
        key: dateToYmd(cellDate),
        outsideMonth: true,
      });
    }
    for (let d = 1; d <= daysInMonth; d++) {
      const key = `${year}-${String(month + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
      cells.push({ day: d, key, outsideMonth: false });
    }
    const lastDayOfMonth = new Date(year, month, daysInMonth);
    const tail = (7 - (cells.length % 7)) % 7;
    for (let j = 1; j <= tail; j++) {
      const cellDate = addDaysLocal(lastDayOfMonth, j);
      cells.push({
        day: cellDate.getDate(),
        key: dateToYmd(cellDate),
        outsideMonth: true,
      });
    }
  }

  const pickerYear = rolling ? horizonStart.getFullYear() : year;
  const pickerMonthIndex = rolling ? horizonStart.getMonth() : month;

  const plannerCalendarYearBounds = useMemo(() => {
    const y = rolling ? horizonStart.getFullYear() : monthAnchor.getFullYear();
    const yNow = new Date().getFullYear();
    return {
      min: Math.min(y, yNow) - 3,
      max: Math.max(y, yNow) + 3,
    };
  }, [horizonStart, monthAnchor, rolling]);

  const [dropHighlightKey, setDropHighlightKey] = useState<string | null>(null);
  const [statusContextMenu, setStatusContextMenu] = useState<{
    pautaId: string;
    x: number;
    y: number;
    currentStatus: PautaStatus;
  } | null>(null);

  useEffect(() => {
    if (!statusContextMenu) return;
    const close = () => setStatusContextMenu(null);
    const handleWindowClick = () => close();
    const handleEsc = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") close();
    };
    window.addEventListener("click", handleWindowClick);
    window.addEventListener("contextmenu", handleWindowClick);
    window.addEventListener("keydown", handleEsc);
    return () => {
      window.removeEventListener("click", handleWindowClick);
      window.removeEventListener("contextmenu", handleWindowClick);
      window.removeEventListener("keydown", handleEsc);
    };
  }, [statusContextMenu]);

  const handleDragOverDay = useCallback(
    (e: DragEvent<HTMLDivElement>, dayKey: string) => {
      e.preventDefault();
      e.dataTransfer.dropEffect = "move";
      setDropHighlightKey(dayKey);
    },
    []
  );

  const handleDragEnterDay = useCallback(
    (e: DragEvent<HTMLDivElement>, dayKey: string) => {
      e.preventDefault();
      setDropHighlightKey(dayKey);
    },
    []
  );

  const handleDragLeaveDay = useCallback(
    (e: DragEvent<HTMLDivElement>, dayKey: string) => {
      const cur = e.currentTarget;
      const rel = e.relatedTarget as Node | null;
      if (rel && cur.contains(rel)) return;
      setDropHighlightKey((k) => (k === dayKey ? null : k));
    },
    []
  );

  const handleDropOnDay = useCallback(
    (e: DragEvent<HTMLDivElement>, dayKey: string) => {
      e.preventDefault();
      setDropHighlightKey(null);
      const pautaId = e.dataTransfer.getData("pautaId");
      if (pautaId?.trim()) {
        void onDropDeadline(pautaId.trim(), dayKey);
        return;
      }
      const streamyardId = e.dataTransfer.getData("streamyardEscalaId");
      if (streamyardId?.trim()) {
        void onDropStreamyard?.(streamyardId.trim(), dayKey);
        return;
      }
      const notaId = e.dataTransfer.getData("notaEscalaId");
      if (notaId?.trim()) {
        void onDropNota?.(notaId.trim(), dayKey);
        return;
      }
      const agendaId = e.dataTransfer.getData("agendaEscalaId");
      if (agendaId?.trim()) {
        void onDropAgenda?.(agendaId.trim(), dayKey);
      }
    },
    [onDropDeadline, onDropStreamyard, onDropNota, onDropAgenda]
  );

  const handleDragStartCard = useCallback((e: DragEvent<HTMLButtonElement>) => {
    const id = e.currentTarget.dataset.pautaId;
    if (id) {
      e.dataTransfer.setData("pautaId", id);
      e.dataTransfer.effectAllowed = "move";
    }
  }, []);

  const handleDragStartStreamyardCard = useCallback(
    (e: DragEvent<HTMLButtonElement>) => {
      const id = e.currentTarget.dataset.streamyardEscalaId;
      if (id) {
        e.dataTransfer.setData("streamyardEscalaId", id);
        e.dataTransfer.effectAllowed = "move";
      }
    },
    []
  );

  const handleDragStartNotaCard = useCallback(
    (e: DragEvent<HTMLButtonElement>) => {
      const id = e.currentTarget.dataset.notaEscalaId;
      if (id) {
        e.dataTransfer.setData("notaEscalaId", id);
        e.dataTransfer.effectAllowed = "move";
      }
    },
    []
  );

  const handleDragStartAgendaCard = useCallback(
    (e: DragEvent<HTMLButtonElement>) => {
      const id = e.currentTarget.dataset.agendaEscalaId;
      if (id) {
        e.dataTransfer.setData("agendaEscalaId", id);
        e.dataTransfer.effectAllowed = "move";
      }
    },
    []
  );

  const handleDragEndCard = useCallback(() => {
    setDropHighlightKey(null);
  }, []);

  type CalendarioDiaItem =
    | { tipo: "feriado"; escala: EscalaRow }
    | { tipo: "plantao"; escala: EscalaRow }
    | { tipo: "streamyard"; escala: EscalaRow }
    | { tipo: "agenda"; escala: EscalaRow }
    | { tipo: "nota"; escala: EscalaRow }
    | { tipo: "pauta"; pauta: PautaRow }
    | { tipo: "ferias"; escala: EscalaRow };

  const CAL_EVENT_ORDER: Record<CalendarioDiaItem["tipo"], number> = {
    feriado: 1,
    plantao: 2,
    streamyard: 3,
    agenda: 4,
    nota: 5,
    pauta: 6,
    ferias: 7,
  };

  const calendarioDiaItemMinutes = (item: CalendarioDiaItem): number | null => {
    if (item.tipo === "plantao" || item.tipo === "streamyard") {
      return plantaoHorarioStartMinutes(item.escala.horario);
    }
    if (item.tipo === "pauta") {
      return deadlineTimeOfDayMinutes(item.pauta.deadline);
    }
    return null;
  };

  const calendarioDiaItemTieBreakId = (item: CalendarioDiaItem): string => {
    if (item.tipo === "pauta") return item.pauta.id;
    return item.escala.id;
  };

  const getCalendarioDiaItens = (dayKey: string): CalendarioDiaItem[] => {
    const items: CalendarioDiaItem[] = [];

    for (const e of escalas) {
      if (!isFeriadoTipo(e.tipo)) continue;
      const ini = e.data_inicio?.trim() ?? "";
      const fim = e.data_fim?.trim() || ini;
      if (dayYmdInFeriasRange(dayKey, ini, fim)) {
        items.push({ tipo: "feriado", escala: e });
      }
    }

    for (const e of escalas) {
      if (isPlantaoTipo(e.tipo) && e.data_inicio?.trim() === dayKey) {
        items.push({ tipo: "plantao", escala: e });
      }
    }

    for (const e of escalas) {
      if (isStreamyardTipo(e.tipo) && e.data_inicio?.trim() === dayKey) {
        items.push({ tipo: "streamyard", escala: e });
      }
    }

    for (const e of escalas) {
      if (isAgendaTipo(e.tipo) && e.data_inicio?.trim() === dayKey) {
        items.push({ tipo: "agenda", escala: e });
      }
    }

    for (const e of escalas) {
      if (isNotasTipo(e.tipo) && e.data_inicio?.trim() === dayKey) {
        items.push({ tipo: "nota", escala: e });
      }
    }

    for (const p of pautasPorDia.get(dayKey) ?? []) {
      items.push({ tipo: "pauta", pauta: p });
    }

    for (const e of escalas) {
      if (
        isFeriasTipo(e.tipo) &&
        dayYmdInFeriasRange(dayKey, e.data_inicio, e.data_fim)
      ) {
        items.push({ tipo: "ferias", escala: e });
      }
    }

    // Ordem fixa: Feriado → Plantão → Streamyard → Agenda → Ministros → Notas → Pautas → Férias.
    return items.sort((a, b) => {
      const tipoDiff =
        CAL_EVENT_ORDER[a.tipo] - CAL_EVENT_ORDER[b.tipo];
      if (tipoDiff !== 0) return tipoDiff;
      const ma = calendarioDiaItemMinutes(a);
      const mb = calendarioDiaItemMinutes(b);
      const aHas = ma != null;
      const bHas = mb != null;
      if (aHas && bHas && ma !== mb) return ma - mb;
      if (aHas && !bHas) return -1;
      if (!aHas && bHas) return 1;
      return calendarioDiaItemTieBreakId(a).localeCompare(
        calendarioDiaItemTieBreakId(b),
        "pt-BR"
      );
    });
  };

  const renderCalendarioDiaEfemerides = (dayKey: string) => {
    const list = getEfemeridesForDay(dayKey);
    if (list.length === 0) return null;
    return (
      <div className="mt-1 space-y-1">
        {list.map((ef) => {
          const scopeEmoji = efemerideScopeEmoji(ef.scope);
          const scopeLabel =
            ef.scope === "nacional"
              ? "Nacional"
              : ef.scope === "internacional"
                ? "Internacional"
                : ef.scope === "regional"
                  ? "Regional"
                  : null;
          return (
            <div
              key={ef.id}
              data-efemeride-calendario
              title="Efeméride — referência editorial (não editável)"
              className={efemerideCalendarChipClass(ef.category)}
            >
              <TruncatedHoverText
                text={`${efemerideEmoji(ef)} ${ef.title}`.trim()}
                className="line-clamp-2"
              >
                {efemerideEmoji(ef)} {ef.title}
                {scopeEmoji && (
                  <span
                    className="ml-0.5"
                    aria-hidden
                    title={scopeLabel ?? undefined}
                  >
                    {scopeEmoji}
                  </span>
                )}
              </TruncatedHoverText>
            </div>
          );
        })}
      </div>
    );
  };

  const renderCalendarioDiaCards = (dayKey: string) => {
    const itens = getCalendarioDiaItens(dayKey);
    if (itens.length === 0) return null;
    return (
      <div className="mt-1 space-y-1">
        {itens.map((item) => {
          const key =
            item.tipo === "pauta"
              ? `pauta-${item.pauta.id}`
              : `${item.tipo}-${item.escala.id}`;

          if (item.tipo === "feriado") {
            const e = item.escala;
            const ini = e.data_inicio?.trim() ?? "";
            const fim = e.data_fim?.trim() || ini;
            const nomeFeriado = e.coordenador?.trim() || "Feriado";
            const periodoLabel =
              ini === fim
                ? formatDeadlinePtBR(ini)
                : `${formatDeadlinePtBR(ini)} – ${formatDeadlinePtBR(fim)}`;
            return (
              <button
                key={key}
                type="button"
                onClick={(ev) => {
                  ev.stopPropagation();
                  onEscalaCardClick?.(e, dayKey);
                }}
                className="block w-full cursor-pointer rounded border border-violet-400/70 bg-violet-100 px-1.5 py-1 text-left text-[10px] font-medium leading-snug text-violet-950 shadow-sm transition hover:ring-2 hover:ring-violet-400/50 focus-visible:outline focus-visible:ring-2 focus-visible:ring-violet-500"
              >
                <TruncatedHoverText
                  text={`👑 ${nomeFeriado}: ${escalaUsuarioNome(e)}`}
                  className="line-clamp-2 font-semibold"
                />
                {periodoLabel && (
                  <TruncatedHoverText
                    text={periodoLabel}
                    className="mt-0.5 block truncate text-[9px] font-normal tabular-nums opacity-85"
                  />
                )}
              </button>
            );
          }

          if (item.tipo === "plantao") {
            const e = item.escala;
            return (
              <button
                key={key}
                type="button"
                onClick={(ev) => {
                  ev.stopPropagation();
                  onEscalaCardClick?.(e, dayKey);
                }}
                className="block w-full cursor-pointer rounded border border-slate-700/35 bg-slate-800 px-1.5 py-1 text-left text-[10px] font-medium leading-snug text-amber-50 shadow-sm transition hover:ring-2 hover:ring-amber-400/40 focus-visible:outline focus-visible:ring-2 focus-visible:ring-amber-400"
              >
                <TruncatedHoverText
                  text={`Plantão: ${escalaUsuarioNome(e)}`}
                  className="line-clamp-2 font-semibold"
                />
                {e.horario?.trim() && (
                  <TruncatedHoverText
                    text={e.horario.trim()}
                    className="mt-0.5 block truncate text-[9px] font-normal tabular-nums opacity-85"
                  />
                )}
              </button>
            );
          }

          if (item.tipo === "streamyard") {
            const e = item.escala;
            const canDrag = canDragStreamyard?.(e) ?? false;
            return (
              <button
                key={key}
                type="button"
                data-streamyard-escala-id={e.id}
                draggable={canDrag}
                onDragStart={canDrag ? handleDragStartStreamyardCard : undefined}
                onDragEnd={canDrag ? handleDragEndCard : undefined}
                onClick={(ev) => {
                  ev.stopPropagation();
                  onEscalaCardClick?.(e, dayKey);
                }}
                className={`block w-full rounded border border-[#9bb86a]/55 bg-[#c2e381] px-1.5 py-1 text-left text-[10px] font-medium leading-snug text-lime-950 shadow-sm transition hover:bg-[#b8d972] hover:ring-2 hover:ring-[#9bb86a]/40 focus-visible:outline focus-visible:ring-2 focus-visible:ring-[#8fad5c] ${canDrag ? "cursor-grab active:cursor-grabbing" : "cursor-pointer"}`}
              >
                <span className="block font-semibold">Streamyard</span>
                <TruncatedHoverText
                  text={escalaUsuarioNome(e)}
                  className="line-clamp-2 block font-medium"
                />
                {e.horario?.trim() && (
                  <TruncatedHoverText
                    text={e.horario.trim()}
                    className="mt-0.5 block truncate text-[9px] font-normal tabular-nums opacity-85"
                  />
                )}
              </button>
            );
          }

          if (item.tipo === "nota") {
            const e = item.escala;
            const canDrag = canDragNota?.(e) ?? false;
            const preview = e.coordenador?.trim() || "Nota";
            return (
              <button
                key={key}
                type="button"
                data-nota-escala-id={e.id}
                draggable={canDrag}
                onDragStart={canDrag ? handleDragStartNotaCard : undefined}
                onDragEnd={canDrag ? handleDragEndCard : undefined}
                onClick={(ev) => {
                  ev.stopPropagation();
                  onEscalaCardClick?.(e, dayKey);
                }}
                title="Nota privada — só você vê"
                className={`block w-full rounded border border-sky-400/55 bg-sky-100 px-1.5 py-1 text-left text-[10px] font-medium leading-snug text-sky-950 shadow-sm transition hover:bg-sky-200/80 hover:ring-2 hover:ring-sky-400/40 focus-visible:outline focus-visible:ring-2 focus-visible:ring-sky-500 ${canDrag ? "cursor-grab active:cursor-grabbing" : "cursor-pointer"}`}
              >
                <span className="block font-semibold">Nota</span>
                <TruncatedHoverText
                  text={preview}
                  className="line-clamp-2 block font-medium"
                />
              </button>
            );
          }

          if (item.tipo === "agenda") {
            const e = item.escala;
            const canDrag = canDragAgenda?.(e) ?? false;
            return (
              <button
                key={key}
                type="button"
                data-agenda-escala-id={e.id}
                draggable={canDrag}
                onDragStart={canDrag ? handleDragStartAgendaCard : undefined}
                onDragEnd={canDrag ? handleDragEndCard : undefined}
                onClick={(ev) => {
                  ev.stopPropagation();
                  onEscalaCardClick?.(e, dayKey);
                }}
                className={`block w-full rounded border border-orange-300 bg-orange-100 px-1.5 py-1 text-left text-[11px] font-medium leading-snug text-orange-900 shadow-sm transition hover:bg-orange-200/80 hover:ring-2 hover:ring-orange-400/40 focus-visible:outline focus-visible:ring-2 focus-visible:ring-orange-500 ${canDrag ? "cursor-grab active:cursor-grabbing" : "cursor-pointer"}`}
              >
                <span className="block font-semibold">Agenda</span>
                <TruncatedHoverText
                  text={agendaTitulo(e)}
                  className="line-clamp-2"
                />
                <TruncatedHoverText
                  text={agendaEditoria(e)}
                  className="mt-0.5 block truncate text-[10px] font-normal opacity-80"
                />
              </button>
            );
          }

          if (item.tipo === "ferias") {
            const e = item.escala;
            return (
              <button
                key={key}
                type="button"
                onClick={(ev) => {
                  ev.stopPropagation();
                  onEscalaCardClick?.(e, dayKey);
                }}
                className="block w-full cursor-pointer rounded border border-dashed border-emerald-600/45 bg-emerald-50/95 px-1.5 py-0.5 text-left text-[10px] leading-snug text-emerald-900 transition hover:bg-emerald-100/95 focus-visible:outline focus-visible:ring-2 focus-visible:ring-emerald-500"
              >
                ✈️ Férias: {escalaUsuarioNome(e)}
              </button>
            );
          }

          const p = item.pauta;
          const canDrag = canManageDeadlineForPauta?.(p) ?? false;
          const canManagePautaStatus = canManageDeadlineForPauta?.(p) ?? false;
          const edTheme = getEditoriaColorTheme(p.editoria);
          return (
            <button
              key={key}
              type="button"
              data-pauta-calendario-chip
              data-pauta-id={p.id}
              draggable={canDrag}
              onDragStart={canDrag ? handleDragStartCard : undefined}
              onDragEnd={canDrag ? handleDragEndCard : undefined}
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                onPautaChipClick?.(p);
              }}
              onContextMenu={(e) => {
                if (!canManagePautaStatus) return;
                e.preventDefault();
                e.stopPropagation();
                setStatusContextMenu({
                  pautaId: p.id,
                  x: e.clientX,
                  y: e.clientY,
                  currentStatus: p.status,
                });
              }}
              style={{
                backgroundColor: edTheme.tintBg,
                borderLeftWidth: "4px",
                borderLeftStyle: "solid",
                borderLeftColor: edTheme.accent,
                boxShadow: p.demanda_multimidia
                  ? MULTIMIDIA_BADGE_STYLE.cardInsetShadow
                  : undefined,
              }}
              className={`pauta-card block w-full rounded-md border border-slate-200 px-2 py-1.5 text-left text-[11px] leading-snug shadow-[0_1px_2px_rgba(15,23,42,0.04)] transition hover:shadow-sm hover:ring-2 hover:ring-slate-400/30 focus-visible:outline focus-visible:ring-2 focus-visible:ring-blue-500 ${canDrag ? "cursor-grab active:cursor-grabbing" : "cursor-pointer"}`}
            >
              <span className="flex items-start justify-between gap-1">
                <TruncatedHoverText
                  text={p.titulo_provisorio?.trim() || "Sem título"}
                  className="min-w-0 flex-1 font-semibold text-slate-900 line-clamp-2"
                />
                {canManagePautaStatus && (
                  <span
                    aria-hidden
                    title="Clique com o botão direito para alterar status"
                    className="mt-0.5 shrink-0 text-slate-400"
                  >
                    ⋯
                  </span>
                )}
              </span>
              <TruncatedHoverText
                text={reporterNome(p)}
                className="mt-0.5 block truncate text-[10px] font-normal text-slate-600"
              />
              <span className="mt-0.5 block" style={{ color: edTheme.accent }}>
                <TruncatedHoverText
                  text={p.editoria?.trim() || "Sem editoria"}
                  className="block truncate text-[10px] font-semibold"
                />
              </span>
              <span className="mt-1 flex flex-wrap items-center gap-1">
                <StatusCardPill status={p.status} />
                {p.demanda_multimidia ? <MultimidiaChip /> : null}
              </span>
              <span className="mt-0.5 block truncate text-[10px] font-normal tabular-nums text-slate-400">
                {formatDeadlinePtBR(parseDeadlineToYmd(p.deadline))}
              </span>
            </button>
          );
        })}
      </div>
    );
  };

  const dayCellHandlers = (dayKey: string | null) => {
    if (!dayKey) {
      return {};
    }
    return {
      onClick: onDayClick
        ? (e: MouseEvent<HTMLDivElement>) => {
            const t = e.target as HTMLElement;
            if (t.closest("[data-pauta-calendario-chip]")) return;
            onDayClick(dayKey);
          }
        : undefined,
      onDragOver: (e: DragEvent<HTMLDivElement>) =>
        handleDragOverDay(e, dayKey),
      onDragEnter: (e: DragEvent<HTMLDivElement>) =>
        handleDragEnterDay(e, dayKey),
      onDragLeave: (e: DragEvent<HTMLDivElement>) =>
        handleDragLeaveDay(e, dayKey),
      onDrop: (e: DragEvent<HTMLDivElement>) => handleDropOnDay(e, dayKey),
    };
  };

  return (
    <>
      <div className="overflow-hidden rounded-lg border border-viva-rule bg-white">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-viva-rule bg-[#fafafa] px-4 py-3">
        <button
          type="button"
          onClick={rolling ? onPrevHorizon : onPrevMonth}
          className="rounded-md border border-[#d4d4d4] bg-white px-3 py-1.5 text-sm font-medium text-black transition-colors hover:border-viva-green hover:text-viva-green"
        >
          {rolling ? "← Semanas anteriores" : "← Mês anterior"}
        </button>
        <div className="flex min-w-0 flex-1 flex-wrap items-center justify-center gap-2">
          <button
            type="button"
            onClick={onToday}
            className="rounded-md border-2 border-black bg-viva-yellow px-3 py-1 text-sm font-bold text-black transition hover:brightness-95"
          >
            Hoje
          </button>
          <PlannerMonthPicker
            year={pickerYear}
            monthIndex={pickerMonthIndex}
            yearMin={plannerCalendarYearBounds.min}
            yearMax={plannerCalendarYearBounds.max}
            onCommit={onCommitMonth}
            triggerLabel={
              rolling ? formatHorizonRangeTitle(horizonStart) : undefined
            }
          />
        </div>
        <button
          type="button"
          onClick={rolling ? onNextHorizon : onNextMonth}
          className="rounded-md border border-[#d4d4d4] bg-white px-3 py-1.5 text-sm font-medium text-black transition-colors hover:border-viva-green hover:text-viva-green"
        >
          {rolling ? "Próximas semanas →" : "Próximo mês →"}
        </button>
        </div>
        {controlsContent}
        {legendContent}
          <div className="grid grid-cols-7 gap-px border-b border-viva-rule bg-viva-rule">
            {weekLabels.map((w, idx) => (
              <div
                key={w}
                className={`bg-viva-subnav px-1 py-2 text-center text-xs font-bold uppercase tracking-wide ${
                  idx >= 5 ? "text-viva-green" : "text-black"
                }`}
              >
                {w}
              </div>
            ))}
          </div>
          <div className="grid grid-cols-7 items-stretch gap-px bg-slate-200">
            {cells.map((cell, idx) => {
              const dayKey = cell.key;
              const outside = cell.outsideMonth;
              return (
                <div
                  key={idx}
                  className={`h-auto min-h-[150px] p-1 transition-colors sm:min-h-[160px] sm:p-1.5 ${
                    outside
                      ? "bg-slate-50/95"
                      : dropHighlightKey === dayKey
                        ? "bg-blue-50/90 ring-2 ring-inset ring-blue-400/70"
                        : "bg-white"
                  }${onDayClick ? " cursor-pointer" : ""}`}
                  {...dayCellHandlers(dayKey)}
                >
                  <div
                    className={`mb-1 text-right text-xs font-semibold tabular-nums ${
                      outside && !rolling ? "text-slate-400" : "text-slate-500"
                    }`}
                  >
                    {rolling || outside
                      ? calendarOutsideMonthDayLabel(dayKey)
                      : cell.day}
                  </div>
                  {renderCalendarioDiaCards(dayKey)}
                  {renderCalendarioDiaEfemerides(dayKey)}
                </div>
              );
            })}
          </div>
      </div>
      {statusContextMenu && (
        <div
          className="fixed z-[70] min-w-[180px] rounded-md border border-slate-200 bg-white p-1 shadow-lg"
          style={{
            left: Math.max(8, statusContextMenu.x - 10),
            top: Math.max(8, statusContextMenu.y - 10),
          }}
          onClick={(ev) => ev.stopPropagation()}
          onContextMenu={(ev) => ev.preventDefault()}
        >
          {STATUS_OPTIONS.map(({ value, label }) => {
            const active = statusContextMenu.currentStatus === value;
            return (
              <button
                key={`ctx-status-${value}`}
                type="button"
                onClick={() => {
                  void onPautaStatusChange?.(statusContextMenu.pautaId, value);
                  setStatusContextMenu(null);
                }}
                className={statusContextOptionClass(value, active)}
              >
                {label}
              </button>
            );
          })}
        </div>
      )}
    </>
  );
}

function statusSelectClassName(status: PautaStatus | null): string {
  const n = normalizeStatus(status);
  const base =
    "w-full min-w-[9.5rem] max-w-full rounded-md border py-1.5 pl-2 pr-[10px] text-xs font-medium shadow-sm transition-colors focus:outline-none focus:ring-2 focus:ring-blue-500/40 disabled:cursor-not-allowed disabled:opacity-60 sm:max-w-[12rem]";
  if (n === "sugerida") return `${base} border-slate-200 bg-slate-100 text-slate-700`;
  if (n === "em producao") return `${base} border-amber-200 bg-amber-100 text-amber-800`;
  if (n === "pronto") return `${base} border-blue-200 bg-blue-100 text-blue-800`;
  if (n === "publicada") return `${base} border-emerald-200 bg-emerald-100 text-emerald-800`;
  return `${base} border-slate-200 bg-slate-100 text-slate-700`;
}

function DeadlineInlineInput({
  pautaId,
  deadline,
  saving,
  onChange,
}: {
  pautaId: string;
  deadline: string | null;
  saving: boolean;
  onChange: (pautaId: string, novaData: string) => void;
}) {
  const ymd = parseDeadlineToYmd(deadline);
  const committed = ymd ?? "";
  const inputRef = useRef<HTMLInputElement>(null);
  const committedRef = useRef(committed);
  const onChangeRef = useRef(onChange);

  committedRef.current = committed;
  onChangeRef.current = onChange;

  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;

    const commit = () => {
      const next = el.value.trim();
      const prev = committedRef.current;
      if (!next || !/^\d{4}-\d{2}-\d{2}$/.test(next)) {
        el.value = prev;
        return;
      }
      if (next === prev) return;
      onChangeRef.current(pautaId, next);
    };

    // Native `change` (not React onChange/`input`) fires when the picker
    // commits — e.g. day click or OK — without tearing down month navigation.
    el.addEventListener("change", commit);
    return () => el.removeEventListener("change", commit);
  }, [pautaId]);

  useEffect(() => {
    const el = inputRef.current;
    if (!el || document.activeElement === el) return;
    if (el.value !== committed) el.value = committed;
  }, [committed]);

  return (
    <input
      ref={inputRef}
      type="date"
      defaultValue={committed}
      onBlur={(e) => {
        const next = e.currentTarget.value.trim();
        const prev = committedRef.current;
        if (!next || !/^\d{4}-\d{2}-\d{2}$/.test(next)) {
          e.currentTarget.value = prev;
          return;
        }
        if (next === prev) return;
        onChange(pautaId, next);
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.currentTarget.blur();
        }
      }}
      disabled={saving}
      aria-label={`Editar prazo da pauta (${formatDeadlinePtBR(ymd)})`}
      className="max-w-[11rem] cursor-pointer rounded border-none bg-transparent p-0 text-sm text-slate-700 hover:bg-slate-100 focus:outline-none focus:ring-0 disabled:cursor-not-allowed disabled:opacity-60"
    />
  );
}

function StatusInlineSelect({
  pautaId,
  status,
  saving,
  onChange,
}: {
  pautaId: string;
  status: PautaStatus;
  saving: boolean;
  onChange: (id: string, value: PautaStatus) => void;
}) {
  const value = coercePautaStatus(status);
  return (
    <select
      aria-label="Alterar status da pauta"
      disabled={saving}
      value={value}
      onChange={(e) => onChange(pautaId, e.target.value as PautaStatus)}
      className={statusSelectClassName(status)}
    >
      {STATUS_OPTIONS.map(({ value: v, label }) => (
        <option key={v} value={v}>
          {label}
        </option>
      ))}
    </select>
  );
}

export function PautasDashboard({
  headerSession = null,
  initialDashboard = null,
}: {
  headerSession?: PautasHeaderSession | null;
  initialDashboard?: DashboardInitialData | null;
}) {
  const [pautas, setPautas] = useState<PautaRow[]>(
    () => (initialDashboard?.pautas ?? []) as PautaRow[]
  );
  const [escalas, setEscalas] = useState<EscalaRow[]>(
    () => (initialDashboard?.escalas ?? []) as unknown as EscalaRow[]
  );
  const [usuariosFiltro, setUsuariosFiltro] = useState<ModalReporterOption[]>(
    () => initialDashboard?.reporters ?? []
  );
  const [loading, setLoading] = useState(!initialDashboard);
  const [error, setError] = useState<string | null>(null);
  const [sortColumn, setSortColumn] = useState<SortColumn>("prazo");
  const [sortDirection, setSortDirection] = useState<SortDirection>("asc");
  const [filtroReporter, setFiltroReporter] = useState("Todos");
  const [filtroEditoria, setFiltroEditoria] = useState("Todos");
  const [selecionadas, setSelecionadas] = useState<string[]>([]);
  const [statusSavingId, setStatusSavingId] = useState<string | null>(null);
  const [deadlineSavingId, setDeadlineSavingId] = useState<string | null>(null);
  const [excluindo, setExcluindo] = useState(false);
  const [feedbackErro, setFeedbackErro] = useState<string | null>(null);
  const [sessionCtx, setSessionCtx] = useState<{
    userId: string;
    email: string;
    nome: string | null;
    funcao: string | null;
    isSuperAdmin: boolean;
    isEditor: boolean;
    ocultoLista: boolean;
  } | null>(
    initialDashboard?.session
      ? {
          ...initialDashboard.session,
          ocultoLista: initialDashboard.session.ocultoLista ?? false,
        }
      : null
  );
  const [listaRows, setListaRows] = useState<PautaRow[]>([]);
  const [listaTotal, setListaTotal] = useState(0);
  const [listaLoading, setListaLoading] = useState(false);
  const [listaLoadingMore, setListaLoadingMore] = useState(false);
  const selectAllRef = useRef<HTMLInputElement>(null);
  const [viewMode, setViewMode] = useState<"lista" | "calendario">(() => {
    const p = readDashboardCalFromStorage();
    return p?.viewMode ?? "calendario";
  });
  const [calendarMonth, setCalendarMonth] = useState(() => {
    const p = readDashboardCalFromStorage();
    if (p) return new Date(p.monthMs);
    const d = new Date();
    return new Date(d.getFullYear(), d.getMonth(), 1);
  });
  const [calendarHorizonStart, setCalendarHorizonStart] = useState(() => {
    const p = readDashboardCalFromStorage();
    if (p) return startOfWeekMonday(new Date(p.horizonStartMs));
    return startOfWeekMonday(new Date());
  });
  const [calendarArchive, setCalendarArchive] = useState(() => {
    const p = readDashboardCalFromStorage();
    return p?.archive === true;
  });

  const skipFirstCalPersistRef = useRef(true);
  const skipEscalaRangeReloadRef = useRef(true);

  useEffect(() => {
    if (skipFirstCalPersistRef.current) {
      skipFirstCalPersistRef.current = false;
      return;
    }
    try {
      const payload: DashboardCalStored = {
        monthMs: calendarMonth.getTime(),
        horizonStartMs: calendarHorizonStart.getTime(),
        archive: calendarArchive,
        viewMode,
      };
      sessionStorage.setItem(DASHBOARD_CAL_STORAGE_KEY, JSON.stringify(payload));
    } catch {
      /* ignore */
    }
  }, [calendarMonth, calendarHorizonStart, calendarArchive, viewMode]);

  const goCalendarToday = useCallback(() => {
    const monday = startOfWeekMonday(new Date());
    setCalendarArchive(false);
    setCalendarHorizonStart(monday);
    setCalendarMonth(new Date(monday.getFullYear(), monday.getMonth(), 1));
    setViewMode("calendario");
  }, []);

  useEffect(() => {
    const onDashboardHome = () => {
      goCalendarToday();
    };
    window.addEventListener(PAUTAS_DASHBOARD_HOME_EVENT, onDashboardHome);
    return () => {
      window.removeEventListener(PAUTAS_DASHBOARD_HOME_EVENT, onDashboardHome);
    };
  }, [goCalendarToday]);

  const [isModalOpen, setIsModalOpen] = useState(false);
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const [modalTitulo, setModalTitulo] = useState("");
  const [modalResumo, setModalResumo] = useState("");
  const [modalSaving, setModalSaving] = useState(false);
  const [modalDeleting, setModalDeleting] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);
  const [modalReporters, setModalReporters] = useState<ModalReporterOption[]>([]);
  const [modalReportersLoading, setModalReportersLoading] = useState(false);
  const [modalReportersError, setModalReportersError] = useState<string | null>(null);
  const [modalReporterId, setModalReporterId] = useState("");
  const [modalEditoria, setModalEditoria] = useState("");
  const [modalStatus, setModalStatus] = useState<PautaStatus>("Sugerida");
  const [modalMultimidia, setModalMultimidia] = useState(false);
  const [modalTiposMultimidia, setModalTiposMultimidia] = useState<
    TipoMultimidia[]
  >([]);
  const [pautaCalendarioSomenteLeitura, setPautaCalendarioSomenteLeitura] =
    useState<PautaRow | null>(null);
  const [modalTab, setModalTab] = useState<
    "pauta" | "streamyard" | "notas" | "agenda" | "escala"
  >("pauta");
  const [escalaFormDirty, setEscalaFormDirty] = useState(false);
  const [escalaSaving, setEscalaSaving] = useState(false);
  const [editingEscala, setEditingEscala] = useState<EscalaRow | null>(null);
  const [editingPauta, setEditingPauta] = useState<PautaRow | null>(null);
  const [editingPautaFontesOrig, setEditingPautaFontesOrig] = useState("");
  const [editingPautaFontesLoaded, setEditingPautaFontesLoaded] =
    useState(false);
  const editingPautaIdRef = useRef<string | null>(null);

  const escalaFormInitial = useMemo((): EscalaInitialValues | undefined => {
    if (!editingEscala?.usuario_id?.trim()) return undefined;
    if (isStreamyardTipo(editingEscala.tipo)) return undefined;
    if (isNotasTipo(editingEscala.tipo)) return undefined;
    if (isAgendaTipo(editingEscala.tipo)) return undefined;
    return {
      id: editingEscala.id,
      tipo: editingEscala.tipo,
      usuario_id: editingEscala.usuario_id.trim(),
      data_inicio: editingEscala.data_inicio,
      data_fim: editingEscala.data_fim,
      coordenador: editingEscala.coordenador,
      horario: editingEscala.horario,
    };
  }, [editingEscala]);

  const streamyardFormInitial = useMemo(():
    | StreamyardInitialValues
    | undefined => {
    if (!editingEscala?.usuario_id?.trim()) return undefined;
    if (!isStreamyardTipo(editingEscala.tipo)) return undefined;
    return {
      id: editingEscala.id,
      usuario_id: editingEscala.usuario_id.trim(),
      horario: editingEscala.horario,
    };
  }, [editingEscala]);

  const notasFormInitial = useMemo((): NotasInitialValues | undefined => {
    if (!editingEscala?.id) return undefined;
    if (!isNotasTipo(editingEscala.tipo)) return undefined;
    return {
      id: editingEscala.id,
      texto: editingEscala.coordenador,
    };
  }, [editingEscala]);

  const agendaFormInitial = useMemo((): AgendaInitialValues | undefined => {
    if (!editingEscala?.id) return undefined;
    if (!isAgendaTipo(editingEscala.tipo)) return undefined;
    return {
      id: editingEscala.id,
      titulo: editingEscala.coordenador,
      editoria: editingEscala.horario,
    };
  }, [editingEscala]);

  const opcoesReporters = useMemo(() => {
    const nomes = usuariosFiltro
      .map((u) => u.nome?.trim() ?? "")
      .filter((nome) => nome.length > 0);
    return nomes.sort((a, b) => a.localeCompare(b, "pt-BR"));
  }, [usuariosFiltro]);

  const opcoesEditorias = useMemo(() => {
    const set = new Set<string>(EDITORIA_OPTIONS);
    for (const p of pautas) {
      const e = p.editoria?.trim();
      if (e) set.add(e);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b, "pt-BR"));
  }, [pautas]);

  const pautasFiltradas = useMemo(() => {
    return pautas.filter((p) => {
      if (filtroReporter !== "Todos") {
        const nome = reporterNome(p);
        if (nome === "—" || nome !== filtroReporter) return false;
      }
      if (filtroEditoria !== "Todos") {
        const ed = p.editoria?.trim() ?? "";
        if (!ed || ed !== filtroEditoria) return false;
      }
      return true;
    });
  }, [pautas, filtroReporter, filtroEditoria]);

  const canManagePauta = useCallback(
    (p: PautaRow) => {
      if (!sessionCtx) return false;
      return canUserEditOrDeletePauta({
        currentUserId: sessionCtx.userId,
        currentUserEmail: sessionCtx.email,
        currentUserRole: sessionCtx.funcao,
        pautaReporterId: p.reporter_id,
        ocultoLista: sessionCtx.ocultoLista,
      });
    },
    [sessionCtx]
  );

  const canDragStreamyard = useCallback(
    (e: EscalaRow) => {
      if (!sessionCtx || !isStreamyardTipo(e.tipo)) return false;
      return canManageStreamyardEntry({
        currentUserId: sessionCtx.userId,
        currentUserEmail: sessionCtx.email,
        currentUserRole: sessionCtx.funcao,
        entryUsuarioId: e.usuario_id,
        ocultoLista: sessionCtx.ocultoLista,
      });
    },
    [sessionCtx]
  );

  const canDragNota = useCallback(
    (e: EscalaRow) => {
      if (!sessionCtx || !isNotasTipo(e.tipo)) return false;
      return canManageNotaPessoal({
        currentUserId: sessionCtx.userId,
        entryUsuarioId: e.usuario_id,
      });
    },
    [sessionCtx]
  );

  const canDragAgenda = useCallback(
    (e: EscalaRow) => {
      if (!sessionCtx || !isAgendaTipo(e.tipo)) return false;
      return canManageAgendaEntry({
        currentUserId: sessionCtx.userId,
        currentUserEmail: sessionCtx.email,
        currentUserRole: sessionCtx.funcao,
        entryUsuarioId: e.usuario_id,
        ocultoLista: sessionCtx.ocultoLista,
      });
    },
    [sessionCtx]
  );

  const opcoesEditoriasAgenda = useMemo(() => {
    const set = new Set<string>(EDITORIA_OPTIONS);
    for (const e of escalas) {
      if (!isAgendaTipo(e.tipo)) continue;
      const ed = e.horario?.trim();
      if (ed) set.add(ed);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b, "pt-BR"));
  }, [escalas]);

  const handleCalendarioPautaChipClick = useCallback(
    (p: PautaRow) => {
      if (!canManagePauta(p)) {
        setPautaCalendarioSomenteLeitura(p);
        return;
      }
      const ymd = parseDeadlineToYmd(p.deadline) ?? dateToYmd(new Date());
      const tipos = p.tipos_multimidia ?? [];
      setPautaCalendarioSomenteLeitura(null);
      setEditingEscala(null);
      setEditingPauta(p);
      editingPautaIdRef.current = p.id;
      setEditingPautaFontesOrig("");
      setEditingPautaFontesLoaded(false);
      setSelectedDate(ymd);
      setModalTitulo(p.titulo_provisorio?.trim() ?? "");
      setModalResumo("");
      setModalReporterId(p.reporter_id?.trim() ?? "");
      setModalEditoria(p.editoria?.trim() ?? "");
      setModalStatus(p.status);
      setModalMultimidia(p.demanda_multimidia === true || tipos.length > 0);
      setModalTiposMultimidia(tipos);
      setModalError(null);
      setModalReportersError(null);
      setModalTab("pauta");
      setEscalaFormDirty(false);
      setEscalaSaving(false);
      setIsModalOpen(true);
      void getPautaDetailAction(p.id).then((res) => {
        if (editingPautaIdRef.current !== p.id) return;
        if (!res.ok) return;
        const fontes = res.row.fontes?.trim() ?? "";
        setModalResumo(fontes);
        setEditingPautaFontesOrig(fontes);
        setEditingPautaFontesLoaded(true);
      });
    },
    [canManagePauta]
  );

  const privilegedSession = useMemo(
    () =>
      sessionCtx
        ? hasPrivilegedEditorAccess({
            isSuperAdmin: sessionCtx.isSuperAdmin,
            isEditor: sessionCtx.isEditor,
            email: sessionCtx.email,
            funcao: sessionCtx.funcao,
          })
        : false,
    [sessionCtx]
  );

  const opcoesReportersFiltro = opcoesReporters;

  const pautasPorDia = useMemo(() => {
    const m = new Map<string, PautaRow[]>();
    for (const p of pautasFiltradas) {
      const key = parseDeadlineToYmd(p.deadline);
      if (!key) continue;
      const arr = m.get(key) ?? [];
      arr.push(p);
      m.set(key, arr);
    }
    for (const arr of m.values()) {
      arr.sort((a, b) =>
        compareText(a.titulo_provisorio, b.titulo_provisorio)
      );
    }
    return m;
  }, [pautasFiltradas]);

  const idsVisiveisGerenciaveis = useMemo(
    () => listaRows.filter((p) => canManagePauta(p)).map((p) => p.id),
    [listaRows, canManagePauta]
  );

  const selecionadasGerenciaveis = useMemo(() => {
    if (selecionadas.length === 0) return [];
    const byId = new Map(pautas.map((p) => [p.id, p]));
    return selecionadas.filter((id) => {
      const p = byId.get(id);
      return p ? canManagePauta(p) : false;
    });
  }, [selecionadas, pautas, canManagePauta]);

  useEffect(() => {
    const el = selectAllRef.current;
    if (!el) return;
    const n = idsVisiveisGerenciaveis.length;
    if (n === 0) {
      el.indeterminate = false;
      return;
    }
    const marcados = idsVisiveisGerenciaveis.filter((id) =>
      selecionadas.includes(id)
    ).length;
    el.indeterminate = marcados > 0 && marcados < n;
  }, [idsVisiveisGerenciaveis, selecionadas]);

  useEffect(() => {
    setSelecionadas((prev) => prev.filter((id) => pautas.some((p) => p.id === id)));
  }, [pautas]);

  const handleSort = useCallback(
    (column: SortColumn) => {
      if (sortColumn === column) {
        setSortDirection((d) => (d === "asc" ? "desc" : "asc"));
      } else {
        setSortColumn(column);
        setSortDirection("asc");
      }
    },
    [sortColumn]
  );

  const escalaQueryInput = useMemo((): LoadDashboardInput => {
    return {
      year: calendarMonth.getFullYear(),
      monthIndex: calendarMonth.getMonth(),
      horizonStartYmd: dateToYmd(calendarHorizonStart),
      archive: calendarArchive,
    };
  }, [calendarMonth, calendarHorizonStart, calendarArchive]);

  const escalaQueryInputRef = useRef(escalaQueryInput);
  escalaQueryInputRef.current = escalaQueryInput;

  const fetchDashboardData = useCallback(async (): Promise<
    | {
        ok: true;
        pautas: PautaRow[];
        escalas: EscalaRow[];
        usuarios: ModalReporterOption[];
        session: {
          userId: string;
          email: string;
          nome: string | null;
          funcao: string | null;
          isSuperAdmin: boolean;
          isEditor: boolean;
          ocultoLista: boolean;
        };
      }
    | { ok: false; error: string }
  > => {
    const res = await loadDashboardAction(escalaQueryInputRef.current);
    if (!res.ok) {
      return {
        ok: false,
        error: res.error || "Não foi possível carregar o painel.",
      };
    }
    return {
      ok: true,
      pautas: res.pautas as PautaRow[],
      escalas: (res.escalas ?? []) as unknown as EscalaRow[],
      usuarios: (res.reporters ?? []) as ModalReporterOption[],
      session: {
        userId: res.session.userId,
        email: res.session.email,
        nome: res.session.nome,
        funcao: res.session.funcao,
        isSuperAdmin: res.session.isSuperAdmin,
        isEditor: res.session.isEditor,
        ocultoLista: res.session.ocultoLista,
      },
    };
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    const res = await fetchDashboardData();
    if (!res.ok) {
      setError(res.error);
      setPautas([]);
      setEscalas([]);
      setUsuariosFiltro([]);
      setSessionCtx(null);
    } else {
      setPautas(res.pautas);
      setEscalas(res.escalas);
      setUsuariosFiltro(res.usuarios);
      setSessionCtx(res.session);
    }
    setLoading(false);
  }, [fetchDashboardData]);

  /** Atualiza pautas/escalas sem `loading` global — preserva o estado de UI. */
  const refreshDashboardData = useCallback(async () => {
    const res = await fetchDashboardData();
    if (!res.ok) {
      setFeedbackErro(
        res.error ||
          "Não foi possível atualizar os dados. Tente recarregar a página."
      );
      return;
    }
    setPautas(res.pautas);
    setEscalas(res.escalas);
    setUsuariosFiltro(res.usuarios);
    setSessionCtx(res.session);
  }, [fetchDashboardData]);

  const refreshDashboardDataRef = useRef(refreshDashboardData);
  refreshDashboardDataRef.current = refreshDashboardData;

  const pautasRef = useRef(pautas);
  pautasRef.current = pautas;
  const escalasRef = useRef(escalas);
  escalasRef.current = escalas;
  const listaRowsRef = useRef(listaRows);
  listaRowsRef.current = listaRows;
  const listaTotalRef = useRef(listaTotal);
  listaTotalRef.current = listaTotal;
  const usuariosFiltroRef = useRef(usuariosFiltro);
  usuariosFiltroRef.current = usuariosFiltro;
  const sessionCtxRef = useRef(sessionCtx);
  sessionCtxRef.current = sessionCtx;
  const viewModeRef = useRef(viewMode);
  viewModeRef.current = viewMode;
  const filtroReporterRef = useRef(filtroReporter);
  filtroReporterRef.current = filtroReporter;
  const filtroEditoriaRef = useRef(filtroEditoria);
  filtroEditoriaRef.current = filtroEditoria;

  const initialDashboardRef = useRef(initialDashboard);
  useEffect(() => {
    const initial = initialDashboardRef.current;
    if (
      initial &&
      sameDashboardQuery(escalaQueryInputRef.current, initial.query)
    ) {
      return;
    }
    void load();
  }, [load]);

  const reloadLista = useCallback(async () => {
    const limit = Math.max(PAUTAS_LIST_PAGE_SIZE, listaRowsRef.current.length);
    const res = await listPautasPageAction({
      offset: 0,
      limit,
      sortColumn,
      sortDirection,
      filtroReporter,
      filtroEditoria,
    });
    if (!res.ok) {
      setFeedbackErro(res.error);
      return;
    }
    setListaRows(res.rows as PautaRow[]);
    setListaTotal(res.total);
  }, [filtroEditoria, filtroReporter, sortColumn, sortDirection]);

  const reloadListaRef = useRef(reloadLista);
  reloadListaRef.current = reloadLista;

  useEffect(() => {
    if (viewMode !== "lista") return;
    let cancelled = false;
    setListaLoading(true);
    void listPautasPageAction({
      offset: 0,
      limit: PAUTAS_LIST_PAGE_SIZE,
      sortColumn,
      sortDirection,
      filtroReporter,
      filtroEditoria,
    }).then((res) => {
      if (cancelled) return;
      if (!res.ok) {
        setFeedbackErro(res.error);
        setListaRows([]);
        setListaTotal(0);
      } else {
        setListaRows(res.rows as PautaRow[]);
        setListaTotal(res.total);
      }
      setListaLoading(false);
    });
    return () => {
      cancelled = true;
    };
  }, [viewMode, sortColumn, sortDirection, filtroReporter, filtroEditoria]);

  const carregarMaisLista = useCallback(async () => {
    if (listaLoadingMore || listaRows.length >= listaTotal) return;
    setListaLoadingMore(true);
    const res = await listPautasPageAction({
      offset: listaRows.length,
      limit: PAUTAS_LIST_PAGE_SIZE,
      sortColumn,
      sortDirection,
      filtroReporter,
      filtroEditoria,
    });
    setListaLoadingMore(false);
    if (!res.ok) {
      setFeedbackErro(res.error);
      return;
    }
    setListaTotal(res.total);
    setListaRows((prev) => {
      const seen = new Set(prev.map((row) => row.id));
      const extra = (res.rows as PautaRow[]).filter((row) => !seen.has(row.id));
      return [...prev, ...extra];
    });
  }, [
    filtroEditoria,
    filtroReporter,
    listaLoadingMore,
    listaRows.length,
    listaTotal,
    sortColumn,
    sortDirection,
  ]);

  /** Realtime: aplica a linha do evento. Recarrega só se o payload vier incompleto. */
  useEffect(() => {
    const client = createBrowserClient();
    let timer: ReturnType<typeof setTimeout> | null = null;
    const fallback = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        void refreshDashboardDataRef.current();
        if (viewModeRef.current === "lista" || listaTotalRef.current > 0) {
          void reloadListaRef.current();
        }
      }, 400);
    };
    const onPauta = (payload: {
      eventType?: string;
      new?: Record<string, unknown>;
      old?: Record<string, unknown>;
    }) => {
      const change = asRowChange(payload);
      if (!change) {
        fallback();
        return;
      }
      const range = dashboardEscalaQueryRange(escalaQueryInputRef.current);
      const users = usuariosFiltroRef.current;
      const calendar = applyCalendarPautaChange(
        pautasRef.current,
        change,
        users,
        range
      );
      if (!calendar.ok) {
        fallback();
        return;
      }
      pautasRef.current = calendar.rows as PautaRow[];
      setPautas(calendar.rows as PautaRow[]);

      const list = applyListPautaChange(
        listaRowsRef.current,
        change,
        users,
        {
          filtroReporter: filtroReporterRef.current,
          filtroEditoria: filtroEditoriaRef.current,
          reporterNome,
        },
        viewModeRef.current === "lista" || listaTotalRef.current > 0
      );
      if (!list.ok) {
        fallback();
        return;
      }
      listaRowsRef.current = list.rows as PautaRow[];
      setListaRows(list.rows as PautaRow[]);
      if (list.totalDelta !== 0) {
        setListaTotal((total) => Math.max(0, total + list.totalDelta));
      }
    };
    const onEscala = (payload: {
      eventType?: string;
      new?: Record<string, unknown>;
      old?: Record<string, unknown>;
    }) => {
      const change = asRowChange(payload);
      if (!change) {
        fallback();
        return;
      }
      const range = dashboardEscalaQueryRange(escalaQueryInputRef.current);
      const next = applyEscalaChange(
        escalasRef.current,
        change,
        sessionCtxRef.current?.userId ?? "",
        usuariosFiltroRef.current,
        range
      );
      if (!next.ok) {
        fallback();
        return;
      }
      escalasRef.current = next.rows as EscalaRow[];
      setEscalas(next.rows as EscalaRow[]);
    };
    const channel = client
      .channel("dashboard-cards")
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "pautas" },
        onPauta
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "escalas" },
        onEscala
      );
    void ensureSupabaseAuthReady(client).then(() => {
      channel.subscribe();
    });
    return () => {
      if (timer) clearTimeout(timer);
      void client.removeChannel(channel);
    };
  }, []);

  useEffect(() => {
    if (skipEscalaRangeReloadRef.current) {
      skipEscalaRangeReloadRef.current = false;
      return;
    }
    let cancelled = false;
    void loadDashboardAction(escalaQueryInput).then((res) => {
      if (cancelled) return;
      if (!res.ok) {
        setFeedbackErro(res.error);
        return;
      }
      const nextPautas = res.pautas as PautaRow[];
      const nextEscalas = (res.escalas ?? []) as unknown as EscalaRow[];
      pautasRef.current = nextPautas;
      escalasRef.current = nextEscalas;
      setPautas(nextPautas);
      setEscalas(nextEscalas);
    });
    return () => {
      cancelled = true;
    };
  }, [escalaQueryInput]);

  useEffect(() => {
    if (!isModalOpen || !sessionCtx) return;
    if (privilegedSession && !sessionCtx.ocultoLista) return;
    setModalReporterId(sessionCtx.userId);
  }, [isModalOpen, sessionCtx, privilegedSession]);

  useEffect(() => {
    if (privilegedSession || !isModalOpen) return;
    if (modalTab === "escala") setModalTab("pauta");
  }, [privilegedSession, isModalOpen, modalTab]);

  useEffect(() => {
    if (!isModalOpen) return;
    let cancelled = false;
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    if (!url?.trim() || !key?.trim()) {
      setModalReportersError(
        "Configure NEXT_PUBLIC_SUPABASE_URL e NEXT_PUBLIC_SUPABASE_ANON_KEY no arquivo .env.local."
      );
      setModalReportersLoading(false);
      return;
    }
    setModalReportersLoading(true);
    setModalReportersError(null);
    void (async () => {
      const repResult = await listReportersForSessionAction();
      if (cancelled) return;
      setModalReportersLoading(false);
      if (!repResult.ok) {
        setModalReportersError(
          repResult.error || "Não foi possível carregar os repórteres."
        );
        setModalReporters([]);
        return;
      }
      setModalReporters((repResult.rows as ModalReporterOption[]) ?? []);
    })();
    return () => {
      cancelled = true;
    };
  }, [isModalOpen]);

  const todosVisiveisSelecionados =
    idsVisiveisGerenciaveis.length > 0 &&
    idsVisiveisGerenciaveis.every((id) => selecionadas.includes(id));

  const handleToggleSelectAll = useCallback(() => {
    setSelecionadas((prev) => {
      if (idsVisiveisGerenciaveis.length === 0) return prev;
      const allMarked = idsVisiveisGerenciaveis.every((id) => prev.includes(id));
      if (allMarked) {
        return prev.filter((id) => !idsVisiveisGerenciaveis.includes(id));
      }
      return [...new Set([...prev, ...idsVisiveisGerenciaveis])];
    });
  }, [idsVisiveisGerenciaveis]);

  const handleToggleLinha = useCallback((id: string) => {
    setSelecionadas((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  }, []);

  const handleExcluirSelecionadas = useCallback(async () => {
    if (selecionadas.length === 0) return;
    if (
      !window.confirm(
        `Excluir ${selecionadas.length} pauta(s) selecionada(s)? Esta ação não pode ser desfeita.`
      )
    ) {
      return;
    }
    setFeedbackErro(null);
    setExcluindo(true);
    const delRes = await deletePautasAction(selecionadas);
    setExcluindo(false);
    if (!delRes.ok) {
      setFeedbackErro(delRes.error || "Não foi possível excluir as pautas.");
      return;
    }
    setSelecionadas([]);
    void refreshDashboardData();
  }, [refreshDashboardData, selecionadas]);

  const handleStatusChange = useCallback(
    async (id: string, newStatus: PautaStatus) => {
      const selectedTargets = selecionadasGerenciaveis.includes(id)
        ? selecionadasGerenciaveis
        : [];
      const targetIds = selectedTargets.length > 0 ? selectedTargets : [id];
      const targetSet = new Set(targetIds);
      const previousStatusById = new Map<string, PautaStatus>();
      for (const row of pautas) {
        if (targetSet.has(row.id)) previousStatusById.set(row.id, row.status);
      }
      for (const row of listaRows) {
        if (targetSet.has(row.id)) previousStatusById.set(row.id, row.status);
      }

      if (targetIds.length === 1) {
        setFeedbackErro(null);
      }

      const applyStatus = (rows: PautaRow[]) =>
        withPautaPatch(rows, targetSet, (p) => ({ ...p, status: newStatus }));
      setPautas(applyStatus);
      setListaRows(applyStatus);
      setStatusSavingId(id);

      const results = await Promise.all(
        targetIds.map(async (targetId) => {
          const upRes = await updatePautaAction(targetId, { status: newStatus });
          return { id: targetId, upRes };
        })
      );

      setStatusSavingId(null);

      const failed = results.filter((r) => !r.upRes.ok);
      if (failed.length > 0) {
        const failedIds = new Set(failed.map((r) => r.id));
        const rollback = (rows: PautaRow[]) =>
          withPautaPatch(rows, failedIds, (p) => ({
            ...p,
            status: previousStatusById.get(p.id) ?? p.status,
          }));
        setPautas(rollback);
        setListaRows(rollback);
        if (targetIds.length === 1) {
          const failed0 = failed[0];
          const firstError =
            failed0 && failed0.upRes.ok === false ? failed0.upRes.error : undefined;
          setFeedbackErro(
            firstError === PAUTA_ACCESS_DENIED
              ? PAUTA_ACCESS_DENIED
              : firstError || "Não foi possível atualizar o status."
          );
        }
      }
    },
    [listaRows, pautas, selecionadasGerenciaveis]
  );

  const handleCalendarStatusChange = useCallback(
    async (id: string, newStatus: PautaStatus) => {
      setFeedbackErro(null);
      const row = pautas.find((p) => p.id === id);
      if (!row) return;
      const previous = row.status;
      if (previous === newStatus) return;

      const ids = new Set([id]);
      const applyStatus = (rows: PautaRow[]) =>
        withPautaPatch(rows, ids, (p) => ({ ...p, status: newStatus }));
      setPautas(applyStatus);
      setListaRows(applyStatus);
      setStatusSavingId(id);
      const upRes = await updatePautaAction(id, { status: newStatus });
      setStatusSavingId(null);

      if (!upRes.ok) {
        const rollback = (rows: PautaRow[]) =>
          withPautaPatch(rows, ids, (p) => ({ ...p, status: previous }));
        setPautas(rollback);
        setListaRows(rollback);
        setFeedbackErro(
          upRes.error === PAUTA_ACCESS_DENIED
            ? PAUTA_ACCESS_DENIED
            : upRes.error || "Não foi possível atualizar o status."
        );
      }
    },
    [pautas]
  );

  const handleDeadlineChange = useCallback(
    async (pautaId: string, novaData: string) => {
      const ymd = novaData.trim();
      if (!ymd || !/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return;
      setFeedbackErro(null);
      const row =
        listaRows.find((p) => p.id === pautaId) ??
        pautas.find((p) => p.id === pautaId);
      if (!row) return;

      const prevYmd = parseDeadlineToYmd(row.deadline);
      if (prevYmd === ymd) return;

      const previousDeadline = row.deadline;
      const ids = new Set([pautaId]);
      const applyDeadline = (rows: PautaRow[]) =>
        withPautaPatch(rows, ids, (p) => ({ ...p, deadline: ymd }));

      setPautas(applyDeadline);
      setListaRows(applyDeadline);
      setDeadlineSavingId(pautaId);

      const upRes = await updatePautaAction(pautaId, { deadline: ymd });

      setDeadlineSavingId(null);

      if (!upRes.ok) {
        const rollbackDeadline = (rows: PautaRow[]) =>
          withPautaPatch(rows, ids, (p) => ({
            ...p,
            deadline: previousDeadline,
          }));
        setPautas(rollbackDeadline);
        setListaRows(rollbackDeadline);
        setFeedbackErro(
          upRes.error === PAUTA_ACCESS_DENIED
            ? PAUTA_ACCESS_DENIED
            : upRes.error || "Não foi possível atualizar o prazo."
        );
      }
    },
    [listaRows, pautas]
  );

  const handleCalendarDeadlineDrop = useCallback(
    async (pautaId: string, targetYmd: string) => {
      setFeedbackErro(null);
      const row = pautas.find((p) => p.id === pautaId);
      if (!row) return;
      if (parseDeadlineToYmd(row.deadline) === targetYmd) return;

      const previousDeadline = row.deadline;
      const ids = new Set([pautaId]);
      const applyDeadline = (rows: PautaRow[]) =>
        withPautaPatch(rows, ids, (p) => ({ ...p, deadline: targetYmd }));

      setPautas(applyDeadline);
      setListaRows(applyDeadline);

      const upRes = await updatePautaAction(pautaId, { deadline: targetYmd });

      if (!upRes.ok) {
        const rollbackDeadline = (rows: PautaRow[]) =>
          withPautaPatch(rows, ids, (p) => ({
            ...p,
            deadline: previousDeadline,
          }));
        setPautas(rollbackDeadline);
        setListaRows(rollbackDeadline);
        setFeedbackErro(
          upRes.error === PAUTA_ACCESS_DENIED
            ? PAUTA_ACCESS_DENIED
            : upRes.error || "Não foi possível atualizar o prazo."
        );
      }
    },
    [pautas]
  );

  const handleCalendarStreamyardDrop = useCallback(
    async (escalaId: string, targetYmd: string) => {
      setFeedbackErro(null);
      const row = escalas.find((e) => e.id === escalaId);
      if (!row) return;
      if (row.data_inicio?.trim() === targetYmd) return;

      const previousDate = row.data_inicio;

      setEscalas((rows) =>
        rows.map((e) =>
          e.id === escalaId ? { ...e, data_inicio: targetYmd } : e
        )
      );

      const res = await moveStreamyardToDateAction(escalaId, targetYmd);

      if (!res.ok) {
        setEscalas((rows) =>
          rows.map((e) =>
            e.id === escalaId ? { ...e, data_inicio: previousDate } : e
          )
        );
        setFeedbackErro(res.error);
      }
    },
    [escalas]
  );

  const handleCalendarNotaDrop = useCallback(
    async (escalaId: string, targetYmd: string) => {
      setFeedbackErro(null);
      const row = escalas.find((e) => e.id === escalaId);
      if (!row || !isNotasTipo(row.tipo)) return;
      const previousDate = row.data_inicio;
      if (previousDate?.trim() === targetYmd) return;

      setEscalas((rows) =>
        rows.map((e) =>
          e.id === escalaId ? { ...e, data_inicio: targetYmd } : e
        )
      );

      const res = await moveNotaToDateAction(escalaId, targetYmd);

      if (!res.ok) {
        setEscalas((rows) =>
          rows.map((e) =>
            e.id === escalaId ? { ...e, data_inicio: previousDate } : e
          )
        );
        setFeedbackErro(res.error);
      }
    },
    [escalas]
  );

  const handleCalendarAgendaDrop = useCallback(
    async (escalaId: string, targetYmd: string) => {
      setFeedbackErro(null);
      const row = escalas.find((e) => e.id === escalaId);
      if (!row || !isAgendaTipo(row.tipo)) return;
      const previousDate = row.data_inicio;
      if (previousDate?.trim() === targetYmd) return;

      setEscalas((rows) =>
        rows.map((e) =>
          e.id === escalaId ? { ...e, data_inicio: targetYmd } : e
        )
      );

      const res = await moveAgendaToDateAction(escalaId, targetYmd);

      if (!res.ok) {
        setEscalas((rows) =>
          rows.map((e) =>
            e.id === escalaId ? { ...e, data_inicio: previousDate } : e
          )
        );
        setFeedbackErro(res.error);
      }
    },
    [escalas]
  );

  const closeNovaPautaModal = useCallback(() => {
    setIsModalOpen(false);
    setSelectedDate(null);
    setModalTitulo("");
    setModalResumo("");
    setModalReporterId("");
    setModalEditoria("");
    setModalStatus("Sugerida");
    setModalMultimidia(false);
    setModalTiposMultimidia([]);
    setModalSaving(false);
    setModalDeleting(false);
    setModalError(null);
    setModalReportersError(null);
    setModalTab("pauta");
    setEscalaFormDirty(false);
    setEscalaSaving(false);
    setEditingEscala(null);
    setEditingPauta(null);
    setEditingPautaFontesOrig("");
    setEditingPautaFontesLoaded(false);
    editingPautaIdRef.current = null;
  }, []);

  const requestCloseDayModal = useCallback(() => {
    if (modalSaving || modalDeleting || escalaSaving) return;
    const origTipos = editingPauta?.tipos_multimidia ?? [];
    const origMultimidia =
      editingPauta != null &&
      (editingPauta.demanda_multimidia === true || origTipos.length > 0);
    const origDeadline = editingPauta
      ? parseDeadlineToYmd(editingPauta.deadline)
      : null;
    const pautaDirty = editingPauta
      ? modalTitulo.trim() !== (editingPauta.titulo_provisorio?.trim() ?? "") ||
        modalResumo.trim() !== editingPautaFontesOrig.trim() ||
        modalReporterId.trim() !== (editingPauta.reporter_id?.trim() ?? "") ||
        modalEditoria.trim() !== (editingPauta.editoria?.trim() ?? "") ||
        modalStatus !== editingPauta.status ||
        modalMultimidia !== origMultimidia ||
        modalTiposMultimidia.join("|") !== origTipos.join("|") ||
        (selectedDate ?? "") !== (origDeadline ?? "")
      : modalTitulo.trim() !== "" ||
        modalResumo.trim() !== "" ||
        modalReporterId.trim() !== "" ||
        modalEditoria.trim() !== "" ||
        modalMultimidia ||
        modalTiposMultimidia.length > 0;
    if (pautaDirty || escalaFormDirty) {
      if (
        !window.confirm(
          "Você tem dados não salvos. Deseja realmente sair?"
        )
      ) {
        return;
      }
    }
    closeNovaPautaModal();
  }, [
    modalSaving,
    modalDeleting,
    escalaSaving,
    modalTitulo,
    modalResumo,
    modalReporterId,
    modalEditoria,
    modalStatus,
    modalMultimidia,
    modalTiposMultimidia,
    selectedDate,
    editingPauta,
    editingPautaFontesOrig,
    escalaFormDirty,
    closeNovaPautaModal,
  ]);

  useEffect(() => {
    if (!isModalOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      requestCloseDayModal();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [isModalOpen, requestCloseDayModal]);

  useEffect(() => {
    if (!pautaCalendarioSomenteLeitura) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      setPautaCalendarioSomenteLeitura(null);
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [pautaCalendarioSomenteLeitura]);

  const handleCalendarDayClick = useCallback((ymd: string) => {
    setSelectedDate(ymd);
    setEditingEscala(null);
    setEditingPauta(null);
    editingPautaIdRef.current = null;
    setEditingPautaFontesOrig("");
    setEditingPautaFontesLoaded(false);
    setModalTitulo("");
    setModalResumo("");
    setModalReporterId("");
    setModalEditoria("");
    setModalStatus("Sugerida");
    setModalMultimidia(false);
    setModalTiposMultimidia([]);
    setModalError(null);
    setModalReportersError(null);
    setModalTab("pauta");
    setEscalaFormDirty(false);
    setEscalaSaving(false);
    setIsModalOpen(true);
  }, []);

  const handleEscalaCardClick = useCallback(
    (row: EscalaRow, dayYmd: string) => {
      setEditingPauta(null);
      editingPautaIdRef.current = null;
      setEditingPautaFontesOrig("");
      setEditingPautaFontesLoaded(false);
      if (isStreamyardTipo(row.tipo)) {
        if (!sessionCtx) return;
        if (
          !canManageStreamyardEntry({
            currentUserId: sessionCtx.userId,
            currentUserEmail: sessionCtx.email,
            currentUserRole: sessionCtx.funcao,
            entryUsuarioId: row.usuario_id,
            ocultoLista: sessionCtx.ocultoLista,
          })
        ) {
          setFeedbackErro(
            "Você só pode editar suas próprias marcações Streamyard."
          );
          return;
        }
        setSelectedDate(dayYmd);
        setEditingEscala(row);
        setModalTitulo("");
        setModalResumo("");
        setModalReporterId("");
        setModalEditoria("");
        setModalStatus("Sugerida");
        setModalMultimidia(false);
        setModalTiposMultimidia([]);
        setModalError(null);
        setModalReportersError(null);
        setModalTab("streamyard");
        setEscalaFormDirty(false);
        setEscalaSaving(false);
        setIsModalOpen(true);
        return;
      }

      if (isNotasTipo(row.tipo)) {
        if (!sessionCtx) return;
        if (
          !canManageNotaPessoal({
            currentUserId: sessionCtx.userId,
            entryUsuarioId: row.usuario_id,
          })
        ) {
          setFeedbackErro("Esta nota é privada e não pode ser acessada.");
          return;
        }
        setSelectedDate(dayYmd);
        setEditingEscala(row);
        setModalTitulo("");
        setModalResumo("");
        setModalReporterId("");
        setModalEditoria("");
        setModalStatus("Sugerida");
        setModalMultimidia(false);
        setModalTiposMultimidia([]);
        setModalError(null);
        setModalReportersError(null);
        setModalTab("notas");
        setEscalaFormDirty(false);
        setEscalaSaving(false);
        setIsModalOpen(true);
        return;
      }

      if (isAgendaTipo(row.tipo)) {
        if (!sessionCtx) return;
        setSelectedDate(dayYmd);
        setEditingEscala(row);
        setModalTitulo("");
        setModalResumo("");
        setModalReporterId("");
        setModalEditoria("");
        setModalStatus("Sugerida");
        setModalMultimidia(false);
        setModalTiposMultimidia([]);
        setModalError(null);
        setModalReportersError(null);
        setModalTab("agenda");
        setEscalaFormDirty(false);
        setEscalaSaving(false);
        setIsModalOpen(true);
        return;
      }

      if (!privilegedSession) {
        setFeedbackErro(
          "Acesso negado. Apenas editores podem gerenciar a escala."
        );
        return;
      }
      setSelectedDate(dayYmd);
      setEditingEscala(row);
      setModalTitulo("");
      setModalResumo("");
      setModalReporterId("");
      setModalEditoria("");
      setModalStatus("Sugerida");
      setModalMultimidia(false);
      setModalTiposMultimidia([]);
      setModalError(null);
      setModalReportersError(null);
      setModalTab("escala");
      setEscalaFormDirty(false);
      setEscalaSaving(false);
      setIsModalOpen(true);
    },
    [privilegedSession, sessionCtx]
  );

  const handleSubmitNovaPautaModal = useCallback(
    async (e: FormEvent<HTMLFormElement>) => {
      e.preventDefault();
      if (!selectedDate) return;
      const titulo = modalTitulo.trim();
      if (!titulo) {
        setModalError("Informe o título.");
        return;
      }
      const editoriaTrim = modalEditoria.trim();
      if (!editoriaTrim) {
        setModalError("Selecione uma editoria.");
        return;
      }
      const assignOtherReporters =
        privilegedSession && !sessionCtx?.ocultoLista;
      if (assignOtherReporters && !modalReporterId.trim()) {
        setModalError("Selecione um repórter.");
        return;
      }
      if (!sessionCtx?.userId) {
        setModalError("Sessão inválida. Atualize a página e tente novamente.");
        return;
      }
      if (modalMultimidia && modalTiposMultimidia.length === 0) {
        setModalError("Selecione ao menos um formato de multimídia.");
        return;
      }
      setModalError(null);
      setModalSaving(true);
      const reporterId = assignOtherReporters
        ? modalReporterId.trim()
        : sessionCtx.userId;
      const tipos = modalMultimidia ? modalTiposMultimidia : [];
      const saveRes = editingPauta
        ? await updatePautaAction(editingPauta.id, {
            titulo_provisorio: titulo,
            ...(editingPautaFontesLoaded
              ? { fontes: modalResumo.trim() || null }
              : {}),
            deadline: selectedDate,
            reporter_id: reporterId,
            editoria: editoriaTrim,
            status: modalStatus,
            demanda_multimidia: modalMultimidia,
            tipos_multimidia: tipos,
          })
        : await createPautaAction({
            titulo_provisorio: titulo,
            fontes: modalResumo.trim() || null,
            deadline: selectedDate,
            reporter_id: reporterId,
            editoria: editoriaTrim,
            status: modalStatus,
            arquivos_urls: [],
            demanda_multimidia: modalMultimidia,
            tipos_multimidia: tipos,
          });
      setModalSaving(false);
      if (!saveRes.ok) {
        setModalError(saveRes.error || "Não foi possível salvar a pauta.");
        return;
      }
      closeNovaPautaModal();
      void refreshDashboardData();
    },
    [
      closeNovaPautaModal,
      refreshDashboardData,
      editingPauta,
      editingPautaFontesLoaded,
      modalEditoria,
      modalReporterId,
      modalResumo,
      modalStatus,
      modalMultimidia,
      modalTiposMultimidia,
      modalTitulo,
      privilegedSession,
      selectedDate,
      sessionCtx,
    ]
  );

  const handleExcluirPautaModal = useCallback(async () => {
    if (!editingPauta || modalSaving || modalDeleting) return;
    if (
      !window.confirm(
        "Excluir esta pauta? Esta ação não pode ser desfeita."
      )
    ) {
      return;
    }
    setModalError(null);
    setModalDeleting(true);
    const delRes = await deletePautasAction([editingPauta.id]);
    setModalDeleting(false);
    if (!delRes.ok) {
      setModalError(delRes.error || "Não foi possível excluir a pauta.");
      return;
    }
    closeNovaPautaModal();
    void refreshDashboardData();
  }, [
    closeNovaPautaModal,
    editingPauta,
    modalDeleting,
    modalSaving,
    refreshDashboardData,
  ]);

  const controlsLinha = (
    <div
      className="flex flex-col items-center justify-between gap-4 border-b border-viva-rule px-[15px] py-3 md:flex-row"
      role="search"
      aria-label="Filtros e visualização"
    >
      <div className="flex w-full items-center gap-3 md:w-auto">
        <select
          id="filtro-reporter"
          value={filtroReporter}
          onChange={(e) => setFiltroReporter(e.target.value)}
          className="w-full min-w-0 rounded-md border border-[#cccccc] bg-white py-2 pl-3 pr-[10px] text-sm font-medium text-black transition-colors focus:border-viva-green focus:outline-none focus:ring-2 focus:ring-viva-green/30 md:w-56"
        >
          <option value="Todos">Todos os Jornalistas</option>
          {opcoesReportersFiltro.map((nome) => (
            <option key={nome} value={nome}>
              {nome}
            </option>
          ))}
        </select>
        <select
          id="filtro-editoria"
          value={filtroEditoria}
          onChange={(e) => setFiltroEditoria(e.target.value)}
          className="w-full min-w-0 rounded-md border border-[#cccccc] bg-white py-2 pl-3 pr-[10px] text-sm font-medium text-black transition-colors focus:border-viva-green focus:outline-none focus:ring-2 focus:ring-viva-green/30 md:w-56"
        >
          <option value="Todos">Todas as Editorias</option>
          {opcoesEditorias.map((ed) => (
            <option key={ed} value={ed}>
              {ed}
            </option>
          ))}
        </select>
      </div>
      <div className="flex w-full flex-wrap items-center justify-end gap-4 md:w-auto">
        <div
          className="inline-flex rounded-md bg-viva-subnav p-0.5"
          role="group"
          aria-label="Alternar entre calendário e lista"
        >
          <button
            type="button"
            onClick={() => setViewMode("calendario")}
            aria-pressed={viewMode === "calendario"}
            className={`inline-flex items-center gap-1.5 rounded px-3 py-1.5 text-sm transition-colors ${
              viewMode === "calendario"
                ? "bg-viva-green font-bold text-white"
                : "font-medium text-[#444] hover:text-black"
            }`}
          >
            <svg
              className="h-4 w-4 shrink-0"
              fill="none"
              viewBox="0 0 24 24"
              strokeWidth={1.5}
              stroke="currentColor"
              aria-hidden
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                d="M6.75 3v2.25M17.25 3v2.25M3 18.75V7.5a2.25 2.25 0 012.25-2.25h13.5A2.25 2.25 0 0121 7.5v11.25m-18 0A2.25 2.25 0 005.25 21h13.5a2.25 2.25 0 002.25-2.25m-18 0v-7.5A2.25 2.25 0 015.25 9h13.5a2.25 2.25 0 012.25 2.25v7.5"
              />
            </svg>
            Calendário
          </button>
          <button
            type="button"
            onClick={() => setViewMode("lista")}
            aria-pressed={viewMode === "lista"}
            className={`inline-flex items-center gap-1.5 rounded px-3 py-1.5 text-sm transition-colors ${
              viewMode === "lista"
                ? "bg-viva-green font-bold text-white"
                : "font-medium text-[#444] hover:text-black"
            }`}
          >
            <svg
              className="h-4 w-4 shrink-0"
              fill="none"
              viewBox="0 0 24 24"
              strokeWidth={1.5}
              stroke="currentColor"
              aria-hidden
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                d="M8.25 6.75h12M8.25 12h12m-12 5.25h12M3.75 6.75h.007v.008H3.75V6.75zm.375 0a.375.375 0 11-.75 0 .375.375 0 01.75 0zM3.75 12h.007v.008H3.75V12zm.375 0a.375.375 0 11-.75 0 .375.375 0 01.75 0zm-.375 5.25h.007v.008H3.75v-.008zm.375 0a.375.375 0 11-.75 0 .375.375 0 01.75 0z"
              />
            </svg>
            Lista
          </button>
        </div>
      </div>
    </div>
  );

  const calendarLegendLinha = (
    <div
      className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b-[5px] border-viva-rule bg-[#fafafa] px-[15px] py-2.5 text-xs text-[#6b6b6b]"
      aria-label="Legenda e filtro rápido por editoria"
    >
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="mr-1 font-semibold text-slate-700">Editorias:</span>
        {EDITORIA_OPTIONS.map((ed) => {
          const theme = getEditoriaColorTheme(ed);
          const selected = filtroEditoria === ed;
          return (
            <button
              key={`legend-ed-${ed}`}
              type="button"
              onClick={() =>
                setFiltroEditoria((prev) => (prev === ed ? "Todos" : ed))
              }
              aria-pressed={selected}
              title={
                selected
                  ? `Remover filtro de ${ed}`
                  : `Filtrar por ${ed}`
              }
              style={{
                backgroundColor: selected ? theme.pillBg : "#ffffff",
                borderColor: selected ? theme.accent : "#e2e8f0",
                color: selected ? theme.pillText : "#334155",
              }}
              className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px] transition hover:border-viva-green focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-viva-green ${
                selected ? "font-bold ring-2 ring-viva-green" : "font-medium"
              }`}
            >
              <span
                className="pauta-color-dot inline-block h-2.5 w-2.5 shrink-0 rounded-full"
                style={{ backgroundColor: theme.accent }}
                aria-hidden
              />
              <span>{theme.short}</span>
            </button>
          );
        })}
        {filtroEditoria !== "Todos" ? (
          <button
            type="button"
            onClick={() => setFiltroEditoria("Todos")}
            className="ml-1 rounded px-1.5 py-0.5 text-[11px] font-medium text-slate-500 underline-offset-2 hover:bg-slate-200/70 hover:text-slate-800 hover:underline"
          >
            Limpar ×
          </button>
        ) : null}
      </div>
      <div className="flex flex-wrap items-center gap-2.5 text-[11px] text-slate-500">
        <span className="font-semibold text-slate-600">Status:</span>
        {STATUS_OPTIONS.map(({ value, label }) => {
          const st = getStatusBadgeStyle(value);
          return (
            <span
              key={`legend-st-${value}`}
              className="inline-flex items-center gap-1"
            >
              <span
                className="pauta-color-dot inline-block h-2 w-2 rounded-full"
                style={{ backgroundColor: st.dot }}
                aria-hidden
              />
              <span>{label}</span>
            </span>
          );
        })}
        <MultimidiaChip />
      </div>
    </div>
  );

  return (
    <div className="mx-auto max-w-page px-4 py-10 sm:px-6 lg:px-8">
      <PautasAppHeader session={headerSession} />

      {loading && (
        <div
          className="rounded-lg border border-slate-200 bg-white px-6 py-12 text-center text-slate-600 shadow-sm"
          role="status"
          aria-live="polite"
        >
          Carregando pautas...
        </div>
      )}

      {!loading && error && (
        <div
          className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"
          role="alert"
        >
          <p className="font-medium">Erro ao carregar</p>
          <p className="mt-1">{error}</p>
          <button
            type="button"
            onClick={() => void load()}
            className="mt-3 rounded-md bg-red-100 px-3 py-1.5 text-xs font-medium text-red-900 hover:bg-red-200"
          >
            Tentar novamente
          </button>
        </div>
      )}

      {!loading && !error && (
        <>
          {feedbackErro && (
            <div
              className="mb-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"
              role="alert"
            >
              <p className="font-medium">Ação não concluída</p>
              <p className="mt-1">{feedbackErro}</p>
              <button
                type="button"
                onClick={() => setFeedbackErro(null)}
                className="mt-2 text-xs font-medium text-red-900 underline hover:no-underline"
              >
                Fechar
              </button>
            </div>
          )}

          {viewMode === "lista" && <div className="mb-6">{controlsLinha}</div>}

          {selecionadas.length > 0 && (
            <div className="mb-4 flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={() => void handleExcluirSelecionadas()}
                disabled={excluindo}
                className="rounded-md bg-red-600 px-4 py-2 text-sm font-medium text-white shadow-sm transition-colors hover:bg-red-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-600 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {excluindo ? "Excluindo…" : `Excluir Selecionadas (${selecionadas.length})`}
              </button>
            </div>
          )}

          {viewMode === "lista" && (listaLoading || listaRows.length === 0) && (
            <div className="mb-6 rounded-lg border border-dashed border-slate-300 bg-white px-6 py-12 text-center text-slate-500">
              {listaLoading ? "Carregando pautas..." : "Nenhuma pauta encontrada."}
            </div>
          )}

          {(viewMode === "calendario" || listaRows.length > 0) && (
            <>
          {viewMode === "lista" && listaRows.length > 0 && (
          <>
          <div className="hidden overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm md:block">
            <div className="overflow-x-auto">
              <table className="min-w-full divide-y divide-slate-200 text-left text-sm">
                <thead className="bg-slate-50">
                  <tr>
                    <th
                      scope="col"
                      className="w-12 whitespace-nowrap px-3 py-3 sm:px-4"
                    >
                      <input
                        ref={selectAllRef}
                        type="checkbox"
                        checked={todosVisiveisSelecionados}
                        onChange={handleToggleSelectAll}
                        disabled={idsVisiveisGerenciaveis.length === 0}
                        className="h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                        aria-label="Selecionar todas as pautas visíveis que você pode excluir"
                      />
                    </th>
                    <SortColumnHeader
                      column="reporter"
                      label="Jornalista"
                      sortColumn={sortColumn}
                      sortDirection={sortDirection}
                      onSort={handleSort}
                      thClassName="whitespace-nowrap"
                    />
                    <SortColumnHeader
                      column="titulo"
                      label="Título provisório"
                      sortColumn={sortColumn}
                      sortDirection={sortDirection}
                      onSort={handleSort}
                    />
                    <SortColumnHeader
                      column="editoria"
                      label="Editoria"
                      sortColumn={sortColumn}
                      sortDirection={sortDirection}
                      onSort={handleSort}
                      thClassName="min-w-[180px]"
                    />
                    <SortColumnHeader
                      column="prazo"
                      label="Prazo"
                      sortColumn={sortColumn}
                      sortDirection={sortDirection}
                      onSort={handleSort}
                      thClassName="whitespace-nowrap"
                    />
                    <SortColumnHeader
                      column="status"
                      label="Status"
                      sortColumn={sortColumn}
                      sortDirection={sortDirection}
                      onSort={handleSort}
                      thClassName="whitespace-nowrap"
                    />
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {listaRows.map((p) => (
                    <tr
                      key={p.id}
                      className="hover:bg-slate-50/80"
                    >
                      <td className="whitespace-nowrap px-3 py-4 sm:px-4">
                        {canManagePauta(p) ? (
                          <input
                            type="checkbox"
                            checked={selecionadas.includes(p.id)}
                            onChange={() => handleToggleLinha(p.id)}
                            className="h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                            aria-label={`Selecionar pauta ${p.titulo_provisorio?.trim() || "sem título"}`}
                          />
                        ) : (
                          <span className="inline-block w-4" aria-hidden />
                        )}
                      </td>
                      <td className="whitespace-nowrap px-4 py-4 text-slate-700 sm:px-6">
                        {reporterNome(p)}
                      </td>
                      <td className="px-4 py-4 font-medium sm:px-6">
                        <div className="flex flex-wrap items-center gap-2">
                          <Link
                            href={`/pauta/${p.id}`}
                            className="text-blue-600 underline-offset-2 hover:text-blue-800 hover:underline"
                          >
                            {p.titulo_provisorio?.trim() || "Sem título"}
                          </Link>
                          {p.demanda_multimidia ? <MultimidiaChip /> : null}
                        </div>
                      </td>
                      <td className="max-w-md px-4 py-4 sm:px-6">
                        <EditoriaBadge editoria={p.editoria} />
                      </td>
                      <td className="whitespace-nowrap px-4 py-4 text-slate-700 sm:px-6">
                        {canManagePauta(p) ? (
                          <DeadlineInlineInput
                            pautaId={p.id}
                            deadline={p.deadline}
                            saving={deadlineSavingId === p.id}
                            onChange={handleDeadlineChange}
                          />
                        ) : (
                          <span className="text-sm tabular-nums text-slate-600">
                            {formatDeadlinePtBR(parseDeadlineToYmd(p.deadline))}
                          </span>
                        )}
                      </td>
                      <td className="whitespace-nowrap px-4 py-4 sm:px-6">
                        {canManagePauta(p) ? (
                          <StatusInlineSelect
                            pautaId={p.id}
                            status={p.status}
                            saving={statusSavingId === p.id}
                            onChange={handleStatusChange}
                          />
                        ) : (
                          <span className="text-sm text-slate-700">
                            {(p.status ?? "").trim() || "—"}
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <ul className="space-y-4 md:hidden" aria-label="Lista de pautas">
            {listaRows.map((p) => (
              <li
                key={`card-${p.id}`}
                className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm"
              >
                <div className="mb-3 flex items-center gap-3 border-b border-slate-100 pb-3">
                  {canManagePauta(p) ? (
                    <input
                      type="checkbox"
                      checked={selecionadas.includes(p.id)}
                      onChange={() => handleToggleLinha(p.id)}
                      className="h-4 w-4 shrink-0 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                      aria-label={`Selecionar pauta ${p.titulo_provisorio?.trim() || "sem título"}`}
                    />
                  ) : null}
                </div>
                <dl className="space-y-3 text-sm">
                  <div>
                    <dt className="text-xs font-medium uppercase tracking-wide text-slate-500">
                      Jornalista
                    </dt>
                    <dd className="mt-0.5 text-slate-900">
                      {reporterNome(p)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs font-medium uppercase tracking-wide text-slate-500">
                      Título provisório
                    </dt>
                    <dd className="mt-0.5 flex flex-wrap items-center gap-2 font-semibold">
                      <Link
                        href={`/pauta/${p.id}`}
                        className="text-blue-600 underline-offset-2 hover:text-blue-800 hover:underline"
                      >
                        {p.titulo_provisorio?.trim() || "Sem título"}
                      </Link>
                      {p.demanda_multimidia ? <MultimidiaChip /> : null}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs font-medium uppercase tracking-wide text-slate-500">
                      Editoria
                    </dt>
                    <dd className="mt-1">
                      <EditoriaBadge editoria={p.editoria} />
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs font-medium uppercase tracking-wide text-slate-500">
                      Prazo
                    </dt>
                    <dd className="mt-0.5 text-slate-700">
                      {canManagePauta(p) ? (
                        <DeadlineInlineInput
                          pautaId={p.id}
                          deadline={p.deadline}
                          saving={deadlineSavingId === p.id}
                          onChange={handleDeadlineChange}
                        />
                      ) : (
                        <span className="text-sm tabular-nums">
                          {formatDeadlinePtBR(parseDeadlineToYmd(p.deadline))}
                        </span>
                      )}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs font-medium uppercase tracking-wide text-slate-500">
                      Status
                    </dt>
                    <dd className="mt-0.5 max-w-full">
                      {canManagePauta(p) ? (
                        <StatusInlineSelect
                          pautaId={p.id}
                          status={p.status}
                          saving={statusSavingId === p.id}
                          onChange={handleStatusChange}
                        />
                      ) : (
                        <span className="text-sm text-slate-800">
                          {(p.status ?? "").trim() || "—"}
                        </span>
                      )}
                    </dd>
                  </div>
                </dl>
              </li>
            ))}
          </ul>
          {listaRows.length < listaTotal && (
            <div className="mt-4 flex justify-center">
              <button
                type="button"
                onClick={() => void carregarMaisLista()}
                disabled={listaLoadingMore}
                className="rounded-md border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 shadow-sm transition-colors hover:bg-slate-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {listaLoadingMore
                  ? "Carregando…"
                  : `Carregar mais (${listaRows.length} de ${listaTotal})`}
              </button>
            </div>
          )}
          </>
          )}

          {viewMode === "calendario" && (
            <PautasCalendar
              monthAnchor={calendarMonth}
              horizonStart={calendarHorizonStart}
              archive={calendarArchive}
              onPrevMonth={() =>
                setCalendarMonth(
                  (d) => new Date(d.getFullYear(), d.getMonth() - 1, 1)
                )
              }
              onNextMonth={() =>
                setCalendarMonth(
                  (d) => new Date(d.getFullYear(), d.getMonth() + 1, 1)
                )
              }
              onCommitMonth={(y, m) => {
                setCalendarArchive(true);
                setCalendarMonth(new Date(y, m, 1));
              }}
              onPrevHorizon={() =>
                setCalendarHorizonStart((d) => addDaysLocal(d, -7))
              }
              onNextHorizon={() =>
                setCalendarHorizonStart((d) => addDaysLocal(d, 7))
              }
              onToday={goCalendarToday}
              pautasPorDia={pautasPorDia}
              escalas={escalas}
              onDropDeadline={handleCalendarDeadlineDrop}
              onDropStreamyard={handleCalendarStreamyardDrop}
              onDropNota={handleCalendarNotaDrop}
              onDropAgenda={handleCalendarAgendaDrop}
              controlsContent={controlsLinha}
              legendContent={calendarLegendLinha}
              onDayClick={handleCalendarDayClick}
              onEscalaCardClick={handleEscalaCardClick}
              onPautaChipClick={handleCalendarioPautaChipClick}
              onPautaStatusChange={handleCalendarStatusChange}
              canManageDeadlineForPauta={canManagePauta}
              canDragStreamyard={canDragStreamyard}
              canDragNota={canDragNota}
              canDragAgenda={canDragAgenda}
            />
          )}
            </>
          )}
        </>
      )}

      {isModalOpen && selectedDate && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          role="presentation"
          onClick={(e) => {
            if (
              e.target === e.currentTarget &&
              !modalSaving &&
              !modalDeleting &&
              !escalaSaving
            ) {
              requestCloseDayModal();
            }
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="calendar-day-modal-title"
            className="max-h-[90vh] w-full max-w-md overflow-y-auto rounded-xl border border-slate-200 bg-white p-6 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <h2
                id="calendar-day-modal-title"
                className="text-lg font-semibold text-slate-900"
              >
                {formatDeadlinePtBR(selectedDate)}
              </h2>
              <button
                type="button"
                onClick={() => requestCloseDayModal()}
                className="shrink-0 rounded-md p-1 text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-400 disabled:cursor-not-allowed disabled:opacity-50"
                aria-label="Fechar"
                disabled={modalSaving || modalDeleting || escalaSaving}
              >
                ×
              </button>
            </div>

            {editingPauta ? null : (
            <div
              className="mt-4 flex gap-1 border-b border-slate-200"
              role="tablist"
              aria-label="Tipo de cadastro"
            >
              <button
                type="button"
                role="tab"
                aria-selected={modalTab === "pauta"}
                onClick={() => setModalTab("pauta")}
                disabled={modalSaving || escalaSaving}
                className={`-mb-px border-b-2 px-3 py-2 text-sm transition-colors disabled:cursor-not-allowed disabled:opacity-60 ${
                  modalTab === "pauta"
                    ? "border-blue-600 font-semibold text-slate-900"
                    : "border-transparent font-medium text-slate-600 hover:text-slate-900"
                }`}
              >
                Nova Pauta
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={modalTab === "streamyard"}
                onClick={() => setModalTab("streamyard")}
                disabled={modalSaving || escalaSaving}
                className={`-mb-px border-b-2 px-3 py-2 text-sm transition-colors disabled:cursor-not-allowed disabled:opacity-60 ${
                  modalTab === "streamyard"
                    ? "border-blue-600 font-semibold text-slate-900"
                    : "border-transparent font-medium text-slate-600 hover:text-slate-900"
                }`}
              >
                Streamyard
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={modalTab === "agenda"}
                onClick={() => setModalTab("agenda")}
                disabled={modalSaving || escalaSaving}
                className={`-mb-px border-b-2 px-3 py-2 text-sm transition-colors disabled:cursor-not-allowed disabled:opacity-60 ${
                  modalTab === "agenda"
                    ? "border-blue-600 font-semibold text-slate-900"
                    : "border-transparent font-medium text-slate-600 hover:text-slate-900"
                }`}
              >
                Agenda
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={modalTab === "notas"}
                onClick={() => setModalTab("notas")}
                disabled={modalSaving || escalaSaving}
                className={`-mb-px border-b-2 px-3 py-2 text-sm transition-colors disabled:cursor-not-allowed disabled:opacity-60 ${
                  modalTab === "notas"
                    ? "border-blue-600 font-semibold text-slate-900"
                    : "border-transparent font-medium text-slate-600 hover:text-slate-900"
                }`}
              >
                Notas
              </button>
              {privilegedSession ? (
                <button
                  type="button"
                  role="tab"
                  aria-selected={modalTab === "escala"}
                  onClick={() => setModalTab("escala")}
                  disabled={modalSaving || escalaSaving}
                  className={`-mb-px border-b-2 px-3 py-2 text-sm transition-colors disabled:cursor-not-allowed disabled:opacity-60 ${
                    modalTab === "escala"
                      ? "border-blue-600 font-semibold text-slate-900"
                      : "border-transparent font-medium text-slate-600 hover:text-slate-900"
                  }`}
                >
                  Escala
                </button>
              ) : null}
            </div>
            )}

            {modalTab === "pauta" && (
              <>
                <p className="mt-3 text-sm text-slate-600">
                  {editingPauta ? "Editar pauta — prazo: " : "Prazo: "}
                  <span className="font-medium text-slate-800">
                    {formatDeadlinePtBR(selectedDate)}
                  </span>
                </p>
                <form
                  className="mt-4 space-y-4"
                  onSubmit={(e) => void handleSubmitNovaPautaModal(e)}
                >
                  {modalError && (
                    <p className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">
                      {modalError}
                    </p>
                  )}
                  <div>
                    <label
                      htmlFor="modal-pauta-titulo"
                      className="block text-sm font-medium text-slate-700"
                    >
                      Título
                    </label>
                    <input
                      id="modal-pauta-titulo"
                      type="text"
                      value={modalTitulo}
                      onChange={(e) => setModalTitulo(e.target.value)}
                      disabled={modalSaving || modalDeleting}
                      autoFocus
                      className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 shadow-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/30 disabled:bg-slate-50 disabled:opacity-70"
                      placeholder="Título provisório"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="modal-pauta-resumo"
                      className="block text-sm font-medium text-slate-700"
                    >
                      Resumo
                    </label>
                    <textarea
                      id="modal-pauta-resumo"
                      value={modalResumo}
                      onChange={(e) => setModalResumo(e.target.value)}
                      disabled={modalSaving || modalDeleting}
                      rows={3}
                      className="mt-1 w-full resize-y rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 shadow-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/30 disabled:bg-slate-50 disabled:opacity-70"
                      placeholder="Resumo ou notas rápidas"
                    />
                  </div>
                  {privilegedSession && !sessionCtx?.ocultoLista ? (
                    <div>
                      <label
                        htmlFor="modal-pauta-reporter"
                        className="block text-sm font-medium text-slate-700"
                      >
                        Repórter
                      </label>
                      {modalReportersLoading && (
                        <p className="mt-1 text-xs text-slate-500" role="status">
                          Carregando repórteres…
                        </p>
                      )}
                      {modalReportersError && !modalReportersLoading && (
                        <p className="mt-1 text-xs text-red-700">
                          {modalReportersError}
                        </p>
                      )}
                      <select
                        id="modal-pauta-reporter"
                        value={modalReporterId}
                        onChange={(e) => setModalReporterId(e.target.value)}
                        disabled={
                          modalSaving ||
                          modalDeleting ||
                          modalReportersLoading ||
                          modalReporters.length === 0
                        }
                        className="mt-1 w-full rounded-lg border border-slate-300 bg-white py-2 pl-3 pr-[10px] text-sm text-slate-900 shadow-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/30 disabled:cursor-not-allowed disabled:bg-slate-50 disabled:opacity-70"
                      >
                        <option value="">Selecione…</option>
                        {modalReporters.map((r) => (
                          <option key={r.id} value={r.id}>
                            {r.nome?.trim() || "Sem nome"}
                          </option>
                        ))}
                      </select>
                      {!modalReportersLoading &&
                        !modalReportersError &&
                        modalReporters.length === 0 && (
                          <p className="mt-1 text-xs text-amber-800">
                            Nenhum usuário cadastrado. Use o Admin.
                          </p>
                        )}
                    </div>
                  ) : (
                    <p className="text-sm text-slate-600">
                      Esta pauta será atribuída a você como repórter.
                    </p>
                  )}
                  <div>
                    <label
                      htmlFor="modal-pauta-editoria"
                      className="block text-sm font-medium text-slate-700"
                    >
                      Editoria
                    </label>
                    <select
                      id="modal-pauta-editoria"
                      value={modalEditoria}
                      onChange={(e) => setModalEditoria(e.target.value)}
                      disabled={modalSaving || modalDeleting}
                      required
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white py-2 pl-3 pr-[10px] text-sm text-slate-900 shadow-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/30 disabled:cursor-not-allowed disabled:bg-slate-50 disabled:opacity-70"
                    >
                      <option value="">{EDITORIA_PLACEHOLDER}</option>
                      {(modalEditoria.trim() &&
                      !EDITORIA_OPTIONS.includes(modalEditoria.trim())
                        ? [modalEditoria.trim(), ...EDITORIA_OPTIONS]
                        : EDITORIA_OPTIONS
                      ).map((ed) => (
                        <option key={ed} value={ed}>
                          {ed}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label
                      htmlFor="modal-pauta-status"
                      className="block text-sm font-medium text-slate-700"
                    >
                      Status
                    </label>
                    <select
                      id="modal-pauta-status"
                      value={modalStatus}
                      onChange={(e) =>
                        setModalStatus(e.target.value as PautaStatus)
                      }
                      disabled={modalSaving || modalDeleting}
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white py-2 pl-3 pr-[10px] text-sm text-slate-900 shadow-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/30 disabled:cursor-not-allowed disabled:bg-slate-50 disabled:opacity-70"
                    >
                      {STATUS_OPTIONS.map(({ value, label }) => (
                        <option key={value} value={value}>
                          {label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <MultimidiaField
                    idPrefix="modal-pauta"
                    checked={modalMultimidia}
                    selected={modalTiposMultimidia}
                    disabled={modalSaving || modalDeleting}
                    onCheckedChange={(next) => {
                      setModalMultimidia(next);
                      if (!next) setModalTiposMultimidia([]);
                    }}
                    onSelectedChange={setModalTiposMultimidia}
                  />
                  <div>
                    <label
                      htmlFor="modal-pauta-data"
                      className="block text-sm font-medium text-slate-700"
                    >
                      Data (prazo)
                    </label>
                    <input
                      id="modal-pauta-data"
                      type="date"
                      value={selectedDate}
                      readOnly={!editingPauta}
                      disabled={modalSaving || modalDeleting || !editingPauta}
                      aria-readonly={!editingPauta}
                      onChange={(e) => {
                        if (!editingPauta) return;
                        const next = e.target.value.trim();
                        if (next) setSelectedDate(next);
                      }}
                      className={
                        editingPauta
                          ? "mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 shadow-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/30 disabled:bg-slate-50 disabled:opacity-70"
                          : "mt-1 w-full cursor-not-allowed rounded-lg border border-slate-200 bg-slate-100 px-3 py-2 text-sm text-slate-700"
                      }
                    />
                  </div>
                  <div className="flex flex-wrap justify-end gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => requestCloseDayModal()}
                      disabled={modalSaving || modalDeleting}
                      className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 shadow-sm transition-colors hover:bg-slate-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-400 disabled:opacity-60"
                    >
                      Cancelar
                    </button>
                    <button
                      type="submit"
                      disabled={modalSaving || modalDeleting}
                      className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white shadow-sm transition-colors hover:bg-blue-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 disabled:opacity-60"
                    >
                      {modalSaving ? "Salvando…" : "Salvar"}
                    </button>
                  </div>
                  {editingPauta ? (
                    <div className="border-t border-slate-200 pt-4">
                      <button
                        type="button"
                        onClick={() => void handleExcluirPautaModal()}
                        disabled={modalSaving || modalDeleting}
                        className="rounded-lg border border-red-300 bg-red-50 px-4 py-2 text-sm font-medium text-red-800 shadow-sm transition-colors hover:bg-red-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-500 disabled:cursor-not-allowed disabled:opacity-60"
                      >
                        {modalDeleting ? "Excluindo…" : "Excluir pauta"}
                      </button>
                      <p className="mt-2 text-xs text-slate-500">
                        Remove o registro do painel. Não é possível desfazer.
                      </p>
                    </div>
                  ) : null}
                </form>
              </>
            )}

            {modalTab === "streamyard" && selectedDate && (
              <div className="mt-4" role="tabpanel">
                <p className="mb-3 text-sm text-slate-600">
                  Data:{" "}
                  <span className="font-medium text-slate-800">
                    {formatDeadlinePtBR(selectedDate)}
                  </span>
                  {editingEscala && isStreamyardTipo(editingEscala.tipo) ? (
                    <>
                      {" "}
                      — editando marcação existente. Use{" "}
                      <span className="font-medium">Excluir</span> no rodapé
                      para remover.
                    </>
                  ) : null}
                </p>
                <StreamyardForm
                  key={
                    editingEscala && isStreamyardTipo(editingEscala.tipo)
                      ? `modal-streamyard-edit-${editingEscala.id}`
                      : `modal-streamyard-new-${selectedDate}`
                  }
                  defaultDateYmd={selectedDate}
                  initialStreamyard={streamyardFormInitial}
                  usuarios={modalReporters}
                  usuariosLoading={modalReportersLoading}
                  canPickUsuario={privilegedSession}
                  currentUserId={sessionCtx?.userId ?? ""}
                  idPrefix="modal-streamyard"
                  onSuccess={() => {
                    closeNovaPautaModal();
                    void refreshDashboardData();
                  }}
                  onDirtyChange={setEscalaFormDirty}
                  onSavingChange={setEscalaSaving}
                />
              </div>
            )}

            {modalTab === "agenda" && selectedDate && (
              <div className="mt-4" role="tabpanel">
                <p className="mb-3 text-sm text-slate-600">
                  Data:{" "}
                  <span className="font-medium text-slate-800">
                    {formatDeadlinePtBR(selectedDate)}
                  </span>
                  {editingEscala && isAgendaTipo(editingEscala.tipo) ? (
                    <>
                      {" "}
                      — editando evento existente. Use{" "}
                      <span className="font-medium">Excluir</span> no rodapé
                      para remover.
                    </>
                  ) : null}
                </p>
                <AgendaForm
                  key={
                    editingEscala && isAgendaTipo(editingEscala.tipo)
                      ? `modal-agenda-edit-${editingEscala.id}`
                      : `modal-agenda-new-${selectedDate}`
                  }
                  defaultDateYmd={selectedDate}
                  initialAgenda={agendaFormInitial}
                  editoriaOptions={opcoesEditoriasAgenda}
                  idPrefix="modal-agenda"
                  onSuccess={() => {
                    closeNovaPautaModal();
                    void refreshDashboardData();
                  }}
                  onDirtyChange={setEscalaFormDirty}
                  onSavingChange={setEscalaSaving}
                />
              </div>
            )}

            {modalTab === "notas" && selectedDate && (
              <div className="mt-4" role="tabpanel">
                <p className="mb-3 text-sm text-slate-600">
                  Data:{" "}
                  <span className="font-medium text-slate-800">
                    {formatDeadlinePtBR(selectedDate)}
                  </span>
                  {editingEscala && isNotasTipo(editingEscala.tipo) ? (
                    <>
                      {" "}
                      — editando nota existente. Use{" "}
                      <span className="font-medium">Excluir</span> no rodapé
                      para remover.
                    </>
                  ) : null}
                </p>
                <NotasForm
                  key={
                    editingEscala && isNotasTipo(editingEscala.tipo)
                      ? `modal-notas-edit-${editingEscala.id}`
                      : `modal-notas-new-${selectedDate}`
                  }
                  defaultDateYmd={selectedDate}
                  initialNota={notasFormInitial}
                  idPrefix="modal-notas"
                  onSuccess={() => {
                    closeNovaPautaModal();
                    void refreshDashboardData();
                  }}
                  onDirtyChange={setEscalaFormDirty}
                  onSavingChange={setEscalaSaving}
                />
              </div>
            )}

            {privilegedSession && modalTab === "escala" && (
              <div className="mt-4" role="tabpanel">
                <p className="mb-3 text-sm text-slate-600">
                  {editingEscala ? (
                    <>
                      Editando entrada de{" "}
                      <span className="font-medium text-slate-800">
                        {formatDeadlinePtBR(selectedDate)}
                      </span>
                      . Use <span className="font-medium">Excluir</span> no
                      rodapé para remover.
                    </>
                  ) : (
                    <>
                      Data do calendário:{" "}
                      <span className="font-medium text-slate-800">
                        {formatDeadlinePtBR(selectedDate)}
                      </span>{" "}
                      — ao escolher o tipo, os campos de data serão preenchidos
                      com este dia (férias: início e fim).
                    </>
                  )}
                </p>
                <EscalaForm
                  key={
                    editingEscala
                      ? `modal-escala-edit-${editingEscala.id}`
                      : `modal-escala-new-${selectedDate}`
                  }
                  variant="embedded"
                  defaultDateYmd={selectedDate}
                  initialEscala={escalaFormInitial}
                  usuarios={modalReporters}
                  usuariosLoading={modalReportersLoading}
                  idPrefix="modal-escala"
                  onSuccess={() => {
                    closeNovaPautaModal();
                    void refreshDashboardData();
                  }}
                  onDirtyChange={setEscalaFormDirty}
                  onSavingChange={setEscalaSaving}
                />
              </div>
            )}
          </div>
        </div>
      )}

      {pautaCalendarioSomenteLeitura && (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center bg-black/50 p-4"
          role="presentation"
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              setPautaCalendarioSomenteLeitura(null);
            }
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="pauta-calendario-sl-title"
            className="max-h-[90vh] w-full max-w-md overflow-y-auto rounded-xl border border-slate-200 bg-white p-6 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <h2
                id="pauta-calendario-sl-title"
                className="text-lg font-semibold text-slate-900"
              >
                Pauta (somente leitura)
              </h2>
              <button
                type="button"
                onClick={() => setPautaCalendarioSomenteLeitura(null)}
                className="shrink-0 rounded-md p-1 text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-400"
                aria-label="Fechar"
              >
                ×
              </button>
            </div>
            <p className="mt-3 text-sm text-slate-600">
              Você pode ver esta pauta no calendário, mas só o repórter
              responsável, editores ou o administrador podem alterá-la.
            </p>
            <div className="mt-4 space-y-4">
              <div>
                <label
                  htmlFor="cal-sl-titulo"
                  className="block text-sm font-medium text-slate-700"
                >
                  Título
                </label>
                <input
                  id="cal-sl-titulo"
                  type="text"
                  value={
                    pautaCalendarioSomenteLeitura.titulo_provisorio?.trim() ||
                    "Sem título"
                  }
                  readOnly
                  disabled
                  className="mt-1 w-full cursor-not-allowed rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-700 opacity-90"
                />
              </div>
              <div>
                <label
                  htmlFor="cal-sl-reporter"
                  className="block text-sm font-medium text-slate-700"
                >
                  Repórter
                </label>
                <input
                  id="cal-sl-reporter"
                  type="text"
                  value={reporterNome(pautaCalendarioSomenteLeitura)}
                  readOnly
                  disabled
                  className="mt-1 w-full cursor-not-allowed rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-700 opacity-90"
                />
              </div>
              <div>
                <label
                  htmlFor="cal-sl-editoria"
                  className="block text-sm font-medium text-slate-700"
                >
                  Editoria
                </label>
                <input
                  id="cal-sl-editoria"
                  type="text"
                  value={pautaCalendarioSomenteLeitura.editoria?.trim() || "—"}
                  readOnly
                  disabled
                  className="mt-1 w-full cursor-not-allowed rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-700 opacity-90"
                />
              </div>
              <div>
                <label
                  htmlFor="cal-sl-prazo"
                  className="block text-sm font-medium text-slate-700"
                >
                  Prazo
                </label>
                <input
                  id="cal-sl-prazo"
                  type="text"
                  value={formatDeadlinePtBR(
                    parseDeadlineToYmd(pautaCalendarioSomenteLeitura.deadline)
                  )}
                  readOnly
                  disabled
                  className="mt-1 w-full cursor-not-allowed rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-700 opacity-90"
                />
              </div>
              <div>
                <label
                  htmlFor="cal-sl-status"
                  className="block text-sm font-medium text-slate-700"
                >
                  Status
                </label>
                <select
                  id="cal-sl-status"
                  value={pautaCalendarioSomenteLeitura.status}
                  disabled
                  className="mt-1 w-full cursor-not-allowed rounded-lg border border-slate-200 bg-slate-50 py-2 pl-3 pr-[10px] text-sm text-slate-700 opacity-90"
                >
                  {STATUS_OPTIONS.map(({ value, label }) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex items-start gap-2 pt-0.5">
                <input
                  id="cal-sl-dm"
                  type="checkbox"
                  checked={pautaCalendarioSomenteLeitura.demanda_multimidia}
                  readOnly
                  disabled
                  className="mt-0.5 h-4 w-4 shrink-0 cursor-not-allowed rounded border-slate-300 text-slate-900 opacity-90"
                />
                <label htmlFor="cal-sl-dm" className="text-sm text-slate-500">
                  Multimídia
                </label>
              </div>
              { (pautaCalendarioSomenteLeitura.tipos_multimidia ?? []).length > 0 ? (
                <ul className="space-y-1 pl-6 text-sm text-slate-600">
                  {(pautaCalendarioSomenteLeitura.tipos_multimidia ?? []).map((tipo) => (
                    <li key={tipo}>{tipo}</li>
                  ))}
                </ul>
              ) : null}
            </div>
            <div className="mt-6 flex flex-wrap justify-end gap-2">
              <Link
                href={`/pauta/${pautaCalendarioSomenteLeitura.id}`}
                className="inline-flex items-center justify-center rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 shadow-sm transition-colors hover:bg-slate-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-400"
              >
                Abrir página completa
              </Link>
              <button
                type="button"
                onClick={() => setPautaCalendarioSomenteLeitura(null)}
                className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white shadow-sm transition-colors hover:bg-slate-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-600"
              >
                Fechar
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

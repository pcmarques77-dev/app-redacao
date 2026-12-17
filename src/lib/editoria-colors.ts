import type { PautaStatus } from "@/lib/pautas-shared";

export type EditoriaColorTheme = {
  /** Rótulo curto para a faixa de legenda do calendário. */
  short: string;
  /** Cor principal (faixa lateral 4px, rótulo de editoria e ponto da legenda). */
  accent: string;
  /** Fundo sutil do card no calendário (Estilo A). */
  tintBg: string;
  /** Cores da pílula na legenda ativa e na visão Lista. */
  pillBg: string;
  pillText: string;
  pillBorder: string;
};

export type StatusBadgeStyle = {
  dot: string;
  bg: string;
  border: string;
  text: string;
};

function normalizeKey(value: string | null | undefined): string {
  return (value ?? "")
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/[-–—]/g, " ")
    .replace(/\s+/g, " ");
}

const FALLBACK_EDITORIA_THEME: EditoriaColorTheme = {
  short: "Sem editoria",
  accent: "#64748b",
  tintBg: "#f8fafc",
  pillBg: "#f1f5f9",
  pillText: "#475569",
  pillBorder: "#cbd5e1",
};

/** Paleta editorial Viva V2 das editorias ativas (WCAG AA >= 4,5:1 no texto). */
const EDITORIA_THEME_BY_KEY: Record<string, EditoriaColorTheme> = {
  "carreira e educacao": {
    short: "Carreira",
    accent: "#ff9c02",
    tintBg: "#fffaf2",
    pillBg: "#fef3c7",
    pillText: "#a35a00",
    pillBorder: "#fcd34d",
  },
  "cidadania e direitos": {
    short: "Cidadania",
    accent: "#412ac0",
    tintBg: "#f7f5ff",
    pillBg: "#ede9fe",
    pillText: "#412ac0",
    pillBorder: "#c4b5fd",
  },
  "cultura e lazer": {
    short: "Cultura",
    accent: "#693780",
    tintBg: "#faf6fc",
    pillBg: "#f3e8ff",
    pillText: "#693780",
    pillBorder: "#d8b4fe",
  },
  dinheiro: {
    short: "Dinheiro",
    accent: "#217d4c",
    tintBg: "#f3fbf7",
    pillBg: "#d1fae5",
    pillText: "#217d4c",
    pillBorder: "#6ee7b7",
  },
  "estilo de vida": {
    short: "Estilo de Vida",
    accent: "#005f6b",
    tintBg: "#f2f8f8",
    pillBg: "#e0f2f3",
    pillText: "#005f6b",
    pillBorder: "#7cc4cb",
  },
  "saude e bem estar": {
    short: "Saúde",
    accent: "#dd0000",
    tintBg: "#fff5f5",
    pillBg: "#fee2e2",
    pillText: "#b80000",
    pillBorder: "#fca5a5",
  },
  tecnologia: {
    short: "Tecnologia",
    accent: "#1b8cb4",
    tintBg: "#f2fafe",
    pillBg: "#e0f2fe",
    pillText: "#136c8c",
    pillBorder: "#7dd3fc",
  },
  viagem: {
    short: "Viagem",
    accent: "#c2410c",
    tintBg: "#fff7f3",
    pillBg: "#ffedd5",
    pillText: "#9a3412",
    pillBorder: "#fdba74",
  },
  carnaval: {
    short: "Carnaval",
    accent: "#c026d3",
    tintBg: "#fdf4ff",
    pillBg: "#fae8ff",
    pillText: "#86198f",
    pillBorder: "#e879f9",
  },
};

export function getEditoriaColorTheme(
  editoria: string | null | undefined
): EditoriaColorTheme {
  const key = normalizeKey(editoria);
  if (!key) return FALLBACK_EDITORIA_THEME;
  return EDITORIA_THEME_BY_KEY[key] ?? FALLBACK_EDITORIA_THEME;
}

export const STATUS_BADGE_STYLES: Record<PautaStatus, StatusBadgeStyle> = {
  Sugerida: {
    dot: "#64748b",
    bg: "#f1f5f9",
    border: "#cbd5e1",
    text: "#475569",
  },
  "Em produção": {
    dot: "#d97706",
    bg: "#fef3c7",
    border: "#fcd34d",
    text: "#92400e",
  },
  Pronto: {
    dot: "#2563eb",
    bg: "#dbeafe",
    border: "#93c5fd",
    text: "#1e40af",
  },
  Publicada: {
    dot: "#059669",
    bg: "#d1fae5",
    border: "#6ee7b7",
    text: "#065f46",
  },
};

export function getStatusBadgeStyle(
  status: PautaStatus | null | undefined
): StatusBadgeStyle {
  if (status && status in STATUS_BADGE_STYLES) {
    return STATUS_BADGE_STYLES[status];
  }
  return STATUS_BADGE_STYLES.Sugerida;
}

export const MULTIMIDIA_BADGE_STYLE = {
  bg: "#f3e8ff",
  text: "#6b21a8",
  border: "#d8b4fe",
  cardInsetShadow: "inset 0 0 0 1px rgba(147, 51, 234, 0.35)",
} as const;

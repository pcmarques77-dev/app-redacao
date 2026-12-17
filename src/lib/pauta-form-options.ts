import { PAUTA_STATUSES, type PautaStatus } from "@/lib/pautas-shared";

const EDITORIAS_PERMANENTES: readonly string[] = [
  "Cultura e Lazer",
  "Dinheiro",
  "Estilo de Vida",
  "Saúde e Bem Estar",
  "Tecnologia",
  "Cidadania e Direitos",
  "Carreira e Educação",
  "Viagem",
];

/** Some das opções da UI depois de `ateYmd` (inclusive). O valor permanece válido no banco. */
const EDITORIAS_SAZONAIS: readonly { nome: string; ateYmd: string }[] = [
  { nome: "Carnaval", ateYmd: "2027-02-18" },
];

export const EDITORIA_PLACEHOLDER = "Selecione uma editoria";

function todayYmdLocal(now: Date): string {
  const y = now.getFullYear();
  const m = now.getMonth() + 1;
  const d = now.getDate();
  return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

function sortEditorias(names: readonly string[]): string[] {
  return [...names].sort((a, b) => a.localeCompare(b, "pt-BR"));
}

/** Editorias permanentes + sazonais ainda vigentes (para selects e legenda). */
export function getEditoriaOptions(now = new Date()): string[] {
  const today = todayYmdLocal(now);
  const sazonais = EDITORIAS_SAZONAIS.filter((e) => today <= e.ateYmd).map(
    (e) => e.nome
  );
  return sortEditorias([...EDITORIAS_PERMANENTES, ...sazonais]);
}

/** Todas as editorias conhecidas, inclusive sazonais já encerradas (validação/import). */
export function listAllEditoriaNames(): string[] {
  return sortEditorias([
    ...EDITORIAS_PERMANENTES,
    ...EDITORIAS_SAZONAIS.map((e) => e.nome),
  ]);
}

export const STATUS_OPTIONS: { value: PautaStatus; label: string }[] =
  PAUTA_STATUSES.map((value) => ({ value, label: value }));

import { isSuperAdminEmail } from "@/lib/admin-acl";

/** Conta master ou flag demo: fora de selects operacionais. */
export function isHiddenOperationalUsuario(args: {
  nome?: string | null;
  email?: string | null;
  oculto_lista_jornalistas?: boolean | null;
}): boolean {
  if (isSuperAdminEmail(args.email)) return true;
  return args.oculto_lista_jornalistas === true;
}

export function isOcultoListaJornalistas(value: unknown): boolean {
  return value === true;
}

export function filterUsuariosForSelects<
  T extends {
    nome: string | null;
    email?: string | null;
    oculto_lista_jornalistas?: boolean | null;
  },
>(rows: T[]): T[] {
  return rows.filter(
    (r) =>
      !isHiddenOperationalUsuario(r) &&
      !isOcultoListaJornalistas(r.oculto_lista_jornalistas)
  );
}

/**
 * Mantém na lista quem já está atribuído, mesmo oculto, para a edição
 * não trocar o jornalista sem querer.
 */
export function withAssignedUsuario<T extends { id: string; nome: string | null }>(
  rows: T[],
  assignedId: string | null | undefined,
  assignedNome?: string | null
): T[] {
  const id = (assignedId ?? "").trim();
  if (!id || rows.some((row) => row.id === id)) return rows;
  const nome = assignedNome?.trim() || "Jornalista oculto";
  return [...rows, { id, nome } as T];
}

/**
 * Nome exibido em pautas/cards quando o registro já passou no filtro de
 * visibilidade. Superadmin continua sem nome; demos visíveis mostram o nome.
 */
export function reporterNomeVisivel(
  reporter:
    | {
        nome?: string | null;
        email?: string | null;
        oculto_lista_jornalistas?: boolean | null;
      }
    | null
    | undefined
): { nome: string | null } | null {
  if (!reporter) return null;
  if (isSuperAdminEmail(reporter.email)) return { nome: null };
  return { nome: reporter.nome ?? null };
}

/** Contas que não entram em reset de senha inicial em lote (admin + demos). */
export function isExcludedFromBatchPasswordReset(args: {
  email: string | null | undefined;
  nome: string | null | undefined;
  oculto_lista_jornalistas?: boolean | null;
}): boolean {
  return isHiddenOperationalUsuario(args);
}

/**
 * Conteúdo cujo autor é usuário oculto (demo) só aparece para o próprio autor
 * e para o superadmin.
 */
export function canViewerSeeAuthoredContent(args: {
  viewerUserId: string;
  viewerIsSuperAdmin: boolean;
  authorUserId: string | null | undefined;
  authorIsOculto: boolean;
}): boolean {
  if (!args.authorIsOculto) return true;
  if (args.viewerIsSuperAdmin) return true;
  const authorId = (args.authorUserId ?? "").trim();
  return authorId !== "" && authorId === args.viewerUserId.trim();
}

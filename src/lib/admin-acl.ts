/** E-mail do super administrador (acesso total ao painel Admin). */
export const SUPER_ADMIN_EMAIL = "editor@viva.com.br";

export function normalizeAdminEmail(email: string | null | undefined): string {
  return (email ?? "").trim().toLowerCase();
}

export function isSuperAdminEmail(email: string | null | undefined): boolean {
  return normalizeAdminEmail(email) === SUPER_ADMIN_EMAIL.toLowerCase();
}

/** Função na tabela `public.usuarios` com permissão de criar utilizadores. */
export function isEditorRole(funcao: string | null | undefined): boolean {
  return (funcao ?? "").trim() === "Editor";
}

/** Super admin ou Editor: gerenciar cadastro de escala (plantão, férias, feriado). */
export function canManageEscala(args: {
  email: string | null | undefined;
  funcao: string | null | undefined;
  /** Conta demo: vê ferramentas, mas mutações de terceiros são bloqueadas nas actions. */
  ocultoLista?: boolean;
}): boolean {
  return isSuperAdminEmail(args.email) || isEditorRole(args.funcao);
}

/**
 * Preferir flags do servidor (`getAdminActor` / `loadDashboardAction`).
 * Evita falso negativo quando o cliente não lê `usuarios.funcao` (RLS).
 * Conta demo (oculto) com cargo Editor continua privilegiada na UI.
 */
export function hasPrivilegedEditorAccess(args: {
  isSuperAdmin?: boolean;
  isEditor?: boolean;
  email?: string | null | undefined;
  funcao?: string | null | undefined;
  ocultoLista?: boolean;
}): boolean {
  if (args.isSuperAdmin || args.isEditor) return true;
  return canManageEscala({
    email: args.email ?? null,
    funcao: args.funcao ?? null,
  });
}

/**
 * Mutação privilegiada (editar/excluir de terceiros).
 * Conta demo nunca usa o atalho de Editor — só o próprio conteúdo.
 */
export function canMutateAsPrivilegedEditor(args: {
  isSuperAdmin?: boolean;
  isEditor?: boolean;
  ocultoLista?: boolean;
}): boolean {
  // Superadmin nunca perde mutação privilegiada, mesmo se marcado oculto por engano.
  if (args.isSuperAdmin) return true;
  if (args.ocultoLista) return false;
  return Boolean(args.isEditor);
}

/** Super admin, Editor (não demo) ou o próprio jornalista: gerenciar Streamyard. */
export function canManageStreamyardEntry(args: {
  currentUserId: string;
  currentUserEmail: string;
  currentUserRole: string | null;
  entryUsuarioId: string | null;
  ocultoLista?: boolean;
}): boolean {
  if (isSuperAdminEmail(args.currentUserEmail)) return true;
  if (!args.ocultoLista && isEditorRole(args.currentUserRole)) return true;
  const uid = (args.entryUsuarioId ?? "").trim();
  return uid !== "" && uid === args.currentUserId;
}

/**
 * Nota pessoal: somente o próprio dono — nem Editor nem super admin.
 * A privacidade depende também de filtrar essas linhas nas queries do servidor.
 */
export function canManageNotaPessoal(args: {
  currentUserId: string;
  entryUsuarioId: string | null;
}): boolean {
  const uid = (args.entryUsuarioId ?? "").trim();
  return uid !== "" && uid === args.currentUserId;
}

/** Quem pode editar ou excluir uma pauta no painel (super admin, Editor não-demo ou autor). */
export function canUserEditOrDeletePauta(args: {
  currentUserId: string;
  currentUserEmail: string;
  currentUserRole: string | null;
  pautaReporterId: string | null;
  ocultoLista?: boolean;
  /** Autor da pauta é conta demo/oculta. */
  authorIsOculto?: boolean;
}): boolean {
  if (isSuperAdminEmail(args.currentUserEmail)) return true;
  const rid = (args.pautaReporterId ?? "").trim();
  const isOwner = rid !== "" && rid === args.currentUserId;
  // Sandbox demo: só autor ou superadmin.
  if (args.authorIsOculto) return isOwner;
  if (args.ocultoLista) return isOwner;
  if (isEditorRole(args.currentUserRole)) return true;
  return isOwner;
}

/** Agenda: Editor/superadmin (não demo) ou dono da linha. */
export function canManageAgendaEntry(args: {
  currentUserId: string;
  currentUserEmail: string;
  currentUserRole: string | null;
  entryUsuarioId: string | null;
  ocultoLista?: boolean;
  authorIsOculto?: boolean;
}): boolean {
  if (isSuperAdminEmail(args.currentUserEmail)) return true;
  const uid = (args.entryUsuarioId ?? "").trim();
  const isOwner = uid !== "" && uid === args.currentUserId;
  if (args.authorIsOculto) return isOwner;
  if (args.ocultoLista) return isOwner;
  if (isEditorRole(args.currentUserRole)) return true;
  return isOwner;
}

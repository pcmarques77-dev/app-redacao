/** Duração máxima da sessão no app (23 horas), contada a partir do primeiro acesso autenticado. */
export const SESSION_WALL_MS = 23 * 60 * 60 * 1000;

/** Cookie httpOnly com início da janela de sessão (amarrado ao user id). */
export const SESSION_START_COOKIE = "pautas_session_start";

/** Valor do cookie: `<userId>:<timestampMs>`. */
export function encodeSessionStartCookie(
  userId: string,
  startedAtMs: number = Date.now()
): string {
  return `${userId.trim()}:${startedAtMs}`;
}

export function parseSessionStartCookie(
  raw: string | undefined | null
): { userId: string; startedAtMs: number } | null {
  const value = (raw ?? "").trim();
  if (!value) return null;
  const sep = value.lastIndexOf(":");
  if (sep <= 0) return null;
  const userId = value.slice(0, sep).trim();
  const ts = value.slice(sep + 1).trim();
  if (!userId || !/^\d{10,}$/.test(ts)) return null;
  const startedAtMs = Number(ts);
  if (!Number.isFinite(startedAtMs)) return null;
  return { userId, startedAtMs };
}

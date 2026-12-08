"use server";

import { createClient } from "@supabase/supabase-js";

const RESET_OK_MESSAGE =
  "Se o e-mail estiver cadastrado, você receberá um link em instantes.";

/** Rate limit simples em memória (por processo). Suficiente para frear abuso leve. */
const RESET_WINDOW_MS = 15 * 60 * 1000;
const RESET_MAX_PER_WINDOW = 5;
const resetAttempts = new Map<string, { count: number; windowStart: number }>();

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

function allowResetAttempt(key: string): boolean {
  const now = Date.now();
  const cur = resetAttempts.get(key);
  if (!cur || now - cur.windowStart > RESET_WINDOW_MS) {
    resetAttempts.set(key, { count: 1, windowStart: now });
    return true;
  }
  if (cur.count >= RESET_MAX_PER_WINDOW) return false;
  cur.count += 1;
  return true;
}

/**
 * Verifica se o e-mail existe em `public.usuarios` e, em caso positivo,
 * envia o link de recuperação / primeiro acesso via Supabase Auth.
 * Resposta genérica (anti-enumeração) + rate limit por e-mail.
 */
export async function solicitarLinkAcesso(
  email: string
): Promise<{ ok: true; message?: string } | { ok: false; error: string }> {
  const trimmed = email.trim().toLowerCase();
  if (!trimmed) {
    return { ok: false, error: "Informe o e-mail." };
  }

  if (!allowResetAttempt(trimmed)) {
    return {
      ok: false,
      error:
        "Muitas tentativas. Aguarde alguns minutos antes de solicitar de novo.",
    };
  }

  const service = getServiceClient();
  if (!service) {
    return {
      ok: false,
      error:
        "Serviço temporariamente indisponível. Avise a equipe técnica (chave de serviço não configurada).",
    };
  }

  const { data, error: qErr } = await service
    .from("usuarios")
    .select("id")
    .eq("email", trimmed)
    .limit(1)
    .maybeSingle();

  if (qErr) {
    return { ok: false, error: qErr.message };
  }

  // Anti-enumeração: mesmo sucesso quando o e-mail não existe.
  if (!data) {
    return { ok: true, message: RESET_OK_MESSAGE };
  }

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
  const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "";
  if (!url.trim() || !anon.trim()) {
    return { ok: false, error: "Configuração do Supabase incompleta." };
  }

  const siteBase =
    process.env.NEXT_PUBLIC_SITE_URL?.trim() || "http://localhost:3000";
  const redirectTo = `${siteBase.replace(/\/$/, "")}/atualizar-senha`;

  const anonAuth = createClient(url, anon, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
  });

  const { error: resetErr } = await anonAuth.auth.resetPasswordForEmail(
    trimmed,
    { redirectTo }
  );

  if (resetErr) {
    // Não revelar se o Auth rejeitou por e-mail inexistente no Auth.
    console.warn("[auth] resetPasswordForEmail:", resetErr.message);
    return { ok: true, message: RESET_OK_MESSAGE };
  }

  return { ok: true, message: RESET_OK_MESSAGE };
}

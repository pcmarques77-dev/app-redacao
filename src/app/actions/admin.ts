"use server";

import { cache } from "react";
import { createClient } from "@supabase/supabase-js";
import { isEditorRole, isSuperAdminEmail } from "@/lib/admin-acl";
import { createServerSupabaseClient } from "@/lib/supabase/server";

/** Linha de `public.usuarios` gerenciada na página Admin. */
export type UsuarioTableRow = {
  id: string;
  nome: string | null;
  email: string | null;
  funcao: string | null;
  data_criacao: string | null;
  oculto_lista_jornalistas: boolean;
};

export type AdminActor =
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
  | { ok: false; error: string };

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

/**
 * Sessão + função em `public.usuarios` (via service role, ignora RLS).
 * `cache()` junta chamadas do mesmo request (cabeçalho e dados da página).
 */
const loadAdminActor = cache(async (): Promise<AdminActor> => {
  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user?.id) {
    return { ok: false, error: "Sessão inválida. Faça login novamente." };
  }
  const email = (user.email ?? "").trim().toLowerCase();

  const admin = getServiceClient();
  if (!admin) {
    return {
      ok: false,
      error:
        "Configure SUPABASE_SERVICE_ROLE_KEY no servidor para esta operação.",
    };
  }

  const { data: row, error } = await admin
    .from("usuarios")
    .select("funcao, nome, oculto_lista_jornalistas")
    .eq("id", user.id)
    .maybeSingle();

  if (error) {
    return { ok: false, error: error.message };
  }

  const isSuperAdmin = isSuperAdminEmail(email);

  // Super admin pode existir só no Auth; garante linha em `usuarios` para FKs (ex.: notas).
  let profile = row as {
    funcao: string | null;
    nome: string | null;
    oculto_lista_jornalistas?: boolean | null;
  } | null;
  if (!profile && isSuperAdmin) {
    const nomeMeta =
      typeof user.user_metadata?.nome === "string"
        ? user.user_metadata.nome.trim()
        : "";
    const { error: upsertErr } = await admin.from("usuarios").upsert(
      {
        id: user.id,
        nome: nomeMeta || "Editor",
        email,
        funcao: "Editor",
        oculto_lista_jornalistas: false,
      },
      { onConflict: "id" }
    );
    if (upsertErr) {
      return { ok: false, error: upsertErr.message };
    }
    profile = {
      funcao: "Editor",
      nome: nomeMeta || "Editor",
      oculto_lista_jornalistas: false,
    };
  }

  const funcaoRaw = profile?.funcao?.trim() ?? null;
  const isEditor = isEditorRole(funcaoRaw);
  const ocultoLista = profile?.oculto_lista_jornalistas === true;

  return {
    ok: true,
    userId: user.id,
    email,
    nome: (profile?.nome ?? "").trim() || null,
    funcao: funcaoRaw,
    isSuperAdmin,
    isEditor,
    ocultoLista,
  };
});

export async function getAdminActor(): Promise<AdminActor> {
  return loadAdminActor();
}

export type SessionPrivileges = {
  userId: string;
  email: string;
  nome: string | null;
  funcao: string | null;
  isSuperAdmin: boolean;
  isEditor: boolean;
  ocultoLista: boolean;
  canManageEscala: boolean;
};

/** Privilégios da sessão via service role (confiável para UI de Plantões / Escala). */
export async function getSessionPrivilegesAction(): Promise<
  { ok: true; session: SessionPrivileges } | { ok: false; error: string }
> {
  const actor = await getAdminActor();
  if (!actor.ok) return { ok: false, error: actor.error };

  const canManage =
    actor.isSuperAdmin || actor.isEditor;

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
      canManageEscala: canManage,
    },
  };
}

export async function listUsuariosTableAction(): Promise<
  | { ok: true; rows: UsuarioTableRow[] }
  | { ok: false; error: string }
> {
  const actor = await getAdminActor();
  if (!actor.ok) return { ok: false, error: actor.error };

  const admin = getServiceClient();
  if (!admin) {
    return {
      ok: false,
      error:
        "Configure SUPABASE_SERVICE_ROLE_KEY no servidor para gerenciar a tabela.",
    };
  }

  let q = admin
    .from("usuarios")
    .select("id, nome, email, funcao, data_criacao, oculto_lista_jornalistas")
    .order("nome", { ascending: true });

  if (!actor.isSuperAdmin && !actor.isEditor) {
    q = q.eq("id", actor.userId);
  }

  const { data, error } = await q;

  if (error) {
    return { ok: false, error: error.message };
  }

  const rows = ((data ?? []) as (Omit<UsuarioTableRow, "oculto_lista_jornalistas"> & {
    oculto_lista_jornalistas?: boolean | null;
  })[])
    .map((row) => ({
      ...row,
      oculto_lista_jornalistas: row.oculto_lista_jornalistas === true,
    }))
    .filter((row) => !isSuperAdminEmail(row.email))
    // Contas ocultas: só superadmin/Editor gerenciam (Editors precisam vê-las para o toggle).
    .filter(
      (row) =>
        actor.isSuperAdmin ||
        actor.isEditor ||
        !row.oculto_lista_jornalistas
    );

  return { ok: true, rows };
}

export async function createUsuariosRowAction(payload: {
  nome: string;
  email: string;
  funcao: string;
  data_criacao: string;
}): Promise<{ ok: true; id: string } | { ok: false; error: string }> {
  const actor = await getAdminActor();
  if (!actor.ok) return { ok: false, error: actor.error };
  if (!actor.isSuperAdmin && !actor.isEditor) {
    return { ok: false, error: "Acesso negado." };
  }
  if (actor.ocultoLista) {
    return { ok: false, error: "Conta demo não pode criar usuários." };
  }

  const nome = payload.nome.trim();
  if (!nome) {
    return { ok: false, error: "O nome é obrigatório." };
  }

  const admin = getServiceClient();
  if (!admin) {
    return {
      ok: false,
      error:
        "Configure SUPABASE_SERVICE_ROLE_KEY no servidor para criar registros.",
    };
  }

  const id = crypto.randomUUID();
  const email = payload.email.trim() || null;
  const funcao = payload.funcao.trim() || null;
  let data_criacao: string | null = null;
  if (payload.data_criacao.trim()) {
    const d = new Date(payload.data_criacao);
    if (Number.isNaN(d.getTime())) {
      return { ok: false, error: "Data de cadastro inválida." };
    }
    data_criacao = d.toISOString();
  }

  const insertRow: Record<string, unknown> = {
    id,
    nome,
    email,
    funcao,
  };
  if (data_criacao) {
    insertRow.data_criacao = data_criacao;
  }

  const { error } = await admin.from("usuarios").insert(insertRow);
  if (error) {
    return { ok: false, error: error.message };
  }

  return { ok: true, id };
}

export async function updateUsuariosRowAction(
  id: string,
  payload: {
    nome: string;
    email: string;
    funcao: string;
    data_criacao: string;
    senha?: string;
    oculto_lista_jornalistas?: boolean;
  }
): Promise<{ ok: true } | { ok: false; error: string }> {
  const actor = await getAdminActor();
  if (!actor.ok) return { ok: false, error: actor.error };

  const admin = getServiceClient();
  if (!admin) {
    return {
      ok: false,
      error:
        "Configure SUPABASE_SERVICE_ROLE_KEY no servidor para atualizar registros.",
    };
  }

  const senhaNova = payload.senha?.trim() ?? "";
  const canSetOculto = actor.isSuperAdmin || actor.isEditor;
  const ocultoLista = payload.oculto_lista_jornalistas === true;

  if (!actor.isSuperAdmin && id !== actor.userId) {
    if (!actor.isEditor) {
      return { ok: false, error: "Acesso negado." };
    }
    const { error } = await admin
      .from("usuarios")
      .update({ oculto_lista_jornalistas: ocultoLista })
      .eq("id", id);
    if (error) {
      return { ok: false, error: error.message };
    }
    return { ok: true };
  }

  const nome = payload.nome.trim();
  if (!nome) {
    return { ok: false, error: "O nome é obrigatório." };
  }

  if (senhaNova) {
    if (senhaNova.length < 6) {
      return {
        ok: false,
        error: "A nova senha deve ter pelo menos 6 caracteres.",
      };
    }
    const { error: pwdErr } = await admin.auth.admin.updateUserById(id, {
      password: senhaNova,
    });
    if (pwdErr) {
      return { ok: false, error: pwdErr.message };
    }
  }

  if (actor.isSuperAdmin) {
    const email = payload.email.trim() || null;
    const funcao = payload.funcao.trim() || null;

    let data_criacao: string | null = null;
    if (payload.data_criacao.trim()) {
      const d = new Date(payload.data_criacao);
      if (Number.isNaN(d.getTime())) {
        return { ok: false, error: "Data de cadastro inválida." };
      }
      data_criacao = d.toISOString();
    }

    const updateRow: Record<string, unknown> = {
      nome,
      email,
      funcao,
      data_criacao,
    };
    if (canSetOculto) {
      updateRow.oculto_lista_jornalistas = ocultoLista;
    }

    const { error } = await admin
      .from("usuarios")
      .update(updateRow)
      .eq("id", id);

    if (error) {
      return { ok: false, error: error.message };
    }
  } else {
    const { data: existing, error: fetchErr } = await admin
      .from("usuarios")
      .select("email, funcao, data_criacao, oculto_lista_jornalistas")
      .eq("id", id)
      .maybeSingle();

    if (fetchErr) {
      return { ok: false, error: fetchErr.message };
    }
    if (!existing) {
      return { ok: false, error: "Registro não encontrado." };
    }

    const updateRow: Record<string, unknown> = {
      nome,
      email: existing.email,
      funcao: existing.funcao,
      data_criacao: existing.data_criacao,
    };
    if (canSetOculto) {
      updateRow.oculto_lista_jornalistas = ocultoLista;
    }

    const { error } = await admin
      .from("usuarios")
      .update(updateRow)
      .eq("id", id);

    if (error) {
      return { ok: false, error: error.message };
    }
  }

  return { ok: true };
}

function authDeleteUserMissingInGoTrue(error: { message?: string }): boolean {
  const m = (error.message ?? "").toLowerCase();
  return (
    m.includes("not found") ||
    m.includes("does not exist") ||
    m.includes("user not found") ||
    m.includes("no user found")
  );
}

/** Remove a conta em Authentication (Admin API) e a linha em `public.usuarios`. */
export async function deleteUsuariosRowAction(
  rowId: string
): Promise<{ ok: true } | { ok: false; error: string }> {
  const actor = await getAdminActor();
  if (!actor.ok) return { ok: false, error: actor.error };

  if (!actor.isSuperAdmin) {
    return { ok: false, error: "Acesso negado." };
  }

  if (rowId === actor.userId) {
    return {
      ok: false,
      error: "Não é possível excluir o registro vinculado ao seu login.",
    };
  }

  const admin = getServiceClient();
  if (!admin) {
    return {
      ok: false,
      error:
        "Configure SUPABASE_SERVICE_ROLE_KEY no servidor para excluir registros.",
    };
  }

  // `pautas.reporter_id` é NO ACTION: precisa limpar antes de apagar o usuário.
  // Escalas já usam ON DELETE CASCADE.
  const { error: pautasDelErr } = await admin
    .from("pautas")
    .delete()
    .eq("reporter_id", rowId);
  if (pautasDelErr) {
    return {
      ok: false,
      error: `Não foi possível remover as pautas do usuário: ${pautasDelErr.message}`,
    };
  }

  const { error: authDelErr } = await admin.auth.admin.deleteUser(rowId);
  if (authDelErr && !authDeleteUserMissingInGoTrue(authDelErr)) {
    return { ok: false, error: authDelErr.message };
  }

  const { error } = await admin.from("usuarios").delete().eq("id", rowId);
  if (error) {
    return { ok: false, error: error.message };
  }

  return { ok: true };
}

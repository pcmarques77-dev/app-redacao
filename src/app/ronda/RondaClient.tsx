"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { getSessionPrivilegesAction } from "@/app/actions/admin";
import { AgendasMinistrosPanel } from "@/components/AgendasMinistrosPanel";
import { PautasAppHeader, type PautasHeaderSession } from "@/components/PautasAppHeader";
import { TruncatedHoverText } from "@/components/TruncatedHoverText";
import { FonteLogo } from "./FonteLogo";

const TRENDS_DISPLAY_LIMIT = 50;

type TrendsSortMode = "date" | "volume";

type NoticiaRonda = {
  titulo: string;
  link: string;
  fonte: string;
  data_publicacao: string;
  publicado_em: string | null;
  /** Ex.: volume aproximado no Google Trends ("10.000+ buscas"). */
  destaque?: string | null;
  /** Volume numérico para ordenação (Google Trends). */
  volumeOrdenacao?: number;
};

function formatRelativePast(iso: string): string {
  const ms = new Date(iso).getTime();
  if (Number.isNaN(ms)) return "—";
  const diffMs = Date.now() - ms;
  const sec = Math.floor(diffMs / 1000);
  if (sec < 15) return "agora";
  if (sec < 60) return `há ${sec} s`;
  const min = Math.floor(sec / 60);
  if (min < 60) return `há ${min} minuto${min === 1 ? "" : "s"}`;
  const h = Math.floor(min / 60);
  return `há ${h} hora${h === 1 ? "" : "s"}`;
}

function formatPublicadoNoSite(iso: string | null): string {
  if (!iso) return "Data no site indisponível";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "Data no site indisponível";
  return d.toLocaleString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function buildApiFetchUrl(apiPath: string, forceRefresh: boolean): string {
  const base = apiPath.startsWith("/") ? apiPath : `/${apiPath}`;
  if (!forceRefresh) return base;
  const sep = base.includes("?") ? "&" : "?";
  return `${base}${sep}refresh=1`;
}

function erroParaMensagem(e: unknown): string {
  if (e instanceof Error) return e.message;
  if (typeof Event !== "undefined" && e instanceof Event) {
    const t = e.type || "evento";
    return `Falha na operação (${t}). Tente de novo.`;
  }
  const s = String(e);
  if (s === "[object Event]") {
    return "Falha de rede ou do navegador. Tente de novo.";
  }
  return s;
}

type RondaRoundTab = {
  id: string;
  label: string;
  /** Se definido, a aba mostra um iframe em vez de buscar `apiPath`. */
  embedUrl?: string;
  /** JSON no formato de `/api/ronda` / `/api/ronda-rss`. Ignorado quando há `embedUrl`. */
  apiPath?: string;
  /** Mensagem quando a lista vem vazia (padrão: texto genérico de ronda). */
  emptyLabel?: string;
  /** Google Trends: permite ordenar por data ou volume de pesquisa. */
  enableDateVolumeSort?: boolean;
  /** Painel próprio (não usa `apiPath` nem embed). */
  panel?: "agendas-ministros";
};

function sortNoticiasTrends(
  items: NoticiaRonda[],
  mode: TrendsSortMode
): NoticiaRonda[] {
  const sorted = [...items].sort((a, b) => {
    if (mode === "volume") {
      const va = a.volumeOrdenacao ?? 0;
      const vb = b.volumeOrdenacao ?? 0;
      if (vb !== va) return vb - va;
    }
    const ta = a.publicado_em ? new Date(a.publicado_em).getTime() : 0;
    const tb = b.publicado_em ? new Date(b.publicado_em).getTime() : 0;
    if (tb !== ta) return tb - ta;
    return (b.volumeOrdenacao ?? 0) - (a.volumeOrdenacao ?? 0);
  });
  return sorted.slice(0, TRENDS_DISPLAY_LIMIT);
}

type RondaClientProps = {
  /** Título principal do cabeçalho (ex.: /ronda-rss ou /radar-pautas). */
  pageTitle?: string;
  /** Endpoint JSON com o mesmo formato de `/api/ronda`. Ignorado quando há `roundTabs`. */
  apiPath?: string;
  /** Abas (ex.: Ronda Gov / Ronda Tech); cada uma com seu `apiPath`. */
  roundTabs?: RondaRoundTab[];
  /** Busca a lista ao abrir ou recarregar a página. */
  autoLoadOnMount?: boolean;
  /** Texto do botão de atualização manual. */
  atualizarLabel?: string;
  /** Se false, não mostra o botão e só carrega o snapshot ao abrir/trocar aba. */
  showAtualizarButton?: boolean;
  /**
   * Se true, o botão grava snapshots RSS (`/api/ronda-rss/push-snapshot`,
   * equivalente a `npm run ronda:push-snapshot`) e depois relê a aba atual.
   */
  pushSnapshotOnAtualizar?: boolean;
  /** Se true, o título do card abre a matéria (sem botão “Ler Matéria”). */
  tituloEhLink?: boolean;
  /** Parágrafo explicativo sob o título (ex.: /ronda-rss sem texto). */
  showHeaderDescription?: boolean;
  /** Barra Calendário / Radar de Pautas / Plantões / Nova Pauta (como no Admin). */
  showMainNavRow?: boolean;
  /** Com `showMainNavRow`, troca o 2.º link para Admin em vez de Radar de Pautas. */
  mainNavSecondIsAdmin?: boolean;
  /** Cabeçalho global do app (logo, cadastro, Admin, Radar, Plantões, Nova Pauta). */
  showPautasAppHeader?: boolean;
  headerSession?: PautasHeaderSession | null;
};

export function RondaClient({
  pageTitle = "Ronda Semiautomática",
  apiPath = "/api/ronda",
  roundTabs,
  autoLoadOnMount = false,
  atualizarLabel = "Atualizar Ronda",
  showAtualizarButton = true,
  pushSnapshotOnAtualizar = false,
  tituloEhLink = false,
  showHeaderDescription = true,
  showMainNavRow = false,
  mainNavSecondIsAdmin = false,
  showPautasAppHeader = false,
  headerSession = null,
}: RondaClientProps) {
  const tabMode = roundTabs != null && roundTabs.length > 0;
  const [activeRoundId, setActiveRoundId] = useState(
    () => roundTabs?.[0]?.id ?? ""
  );

  const activeRoundTab =
    tabMode && roundTabs.length > 0
      ? roundTabs.find((t) => t.id === activeRoundId) ?? roundTabs[0]
      : null;

  const embedUrl = activeRoundTab?.embedUrl?.trim() || undefined;
  const customPanel = activeRoundTab?.panel === "agendas-ministros";

  const effectiveApiPath = tabMode
    ? embedUrl || customPanel
      ? null
      : activeRoundTab?.apiPath ?? roundTabs[0]!.apiPath
    : apiPath;
  const [noticias, setNoticias] = useState<NoticiaRonda[]>([]);
  const [jaBuscou, setJaBuscou] = useState(false);
  const [carregandoLista, setCarregandoLista] = useState(autoLoadOnMount);
  const [erro, setErro] = useState<string | null>(null);
  const autoLoadFeito = useRef(false);
  const [showEscalaNavLink, setShowEscalaNavLink] = useState(false);
  const [trendsSort, setTrendsSort] = useState<TrendsSortMode>("date");

  const enableTrendsSort = !!activeRoundTab?.enableDateVolumeSort;

  const noticiasExibidas = useMemo(() => {
    if (!enableTrendsSort) return noticias;
    return sortNoticiasTrends(noticias, trendsSort);
  }, [enableTrendsSort, noticias, trendsSort]);

  const atualizarRonda = useCallback(async (forceRefresh?: boolean) => {
    if (!effectiveApiPath) {
      setErro(null);
      setCarregandoLista(false);
      setJaBuscou(true);
      setNoticias([]);
      return;
    }
    setErro(null);
    setCarregandoLista(true);
    try {
      const fetchUrl = buildApiFetchUrl(effectiveApiPath, !!forceRefresh);
      const res = await fetch(fetchUrl);
      const raw = await res.text();
      let body: {
        ok?: boolean;
        error?: string;
        noticias?: NoticiaRonda[];
      };
      try {
        body = JSON.parse(raw) as typeof body;
      } catch {
        const snippet = raw.replace(/\s+/g, " ").slice(0, 120);
        throw new Error(
          res.ok
            ? `Resposta da API não é JSON (${snippet || "vazio"}).`
            : `Erro ${res.status}: ${snippet || "sem corpo"}.`
        );
      }
      if (!res.ok || body.ok === false) {
        throw new Error(body.error ?? "Não foi possível carregar a ronda.");
      }
      setNoticias(
        (body.noticias ?? []).map((n) => ({
          ...n,
          destaque: n.destaque ?? null,
          volumeOrdenacao:
            typeof n.volumeOrdenacao === "number" ? n.volumeOrdenacao : 0,
        }))
      );
    } catch (e) {
      setErro(erroParaMensagem(e));
      setNoticias([]);
    } finally {
      setCarregandoLista(false);
      setJaBuscou(true);
    }
  }, [effectiveApiPath]);

  const capturarEAtualizar = useCallback(async () => {
    setErro(null);
    setCarregandoLista(true);
    try {
      if (pushSnapshotOnAtualizar) {
        const res = await fetch("/api/ronda-rss/push-snapshot", {
          method: "POST",
        });
        const raw = await res.text();
        let body: { ok?: boolean; error?: string };
        try {
          body = JSON.parse(raw) as typeof body;
        } catch {
          const snippet = raw.replace(/\s+/g, " ").slice(0, 120);
          throw new Error(
            res.ok
              ? `Resposta do push não é JSON (${snippet || "vazio"}).`
              : `Erro ${res.status}: ${snippet || "sem corpo"}.`
          );
        }
        if (!res.ok || body.ok === false) {
          throw new Error(
            body.error ?? "Não foi possível gravar o snapshot do radar."
          );
        }
      }
      // Após o push (ou no refresh simples), relê a aba — refresh=1 evita cache.
      if (effectiveApiPath) {
        await atualizarRonda(true);
      } else {
        setCarregandoLista(false);
        setJaBuscou(true);
      }
    } catch (e) {
      setErro(erroParaMensagem(e));
      setCarregandoLista(false);
      setJaBuscou(true);
    }
  }, [pushSnapshotOnAtualizar, effectiveApiPath, atualizarRonda]);

  useEffect(() => {
    if (!tabMode || !activeRoundId) return;
    void atualizarRonda().catch((e) => {
      console.error("[RondaClient] atualizarRonda (aba):", e);
    });
  }, [tabMode, activeRoundId, atualizarRonda]);

  useEffect(() => {
    if (tabMode || !autoLoadOnMount || autoLoadFeito.current) return;
    autoLoadFeito.current = true;
    void atualizarRonda().catch((e) => {
      console.error("[RondaClient] atualizarRonda (autoLoad):", e);
    });
  }, [tabMode, autoLoadOnMount, atualizarRonda]);

  useEffect(() => {
    if (!showMainNavRow || showPautasAppHeader) {
      setShowEscalaNavLink(false);
      return;
    }
    let cancelado = false;
    void (async () => {
      try {
        const res = await getSessionPrivilegesAction();
        if (cancelado) return;
        setShowEscalaNavLink(res.ok && res.session.canManageEscala);
      } catch (e) {
        if (!cancelado) {
          console.error("[RondaClient] permissão escala:", e);
          setShowEscalaNavLink(false);
        }
      }
    })();
    return () => {
      cancelado = true;
    };
  }, [showMainNavRow, showPautasAppHeader]);

  return (
    <div className="min-h-screen bg-white">
      <div className="mx-auto max-w-page px-4 py-10 sm:px-6 lg:px-8">
        {showPautasAppHeader ? (
          <PautasAppHeader session={headerSession} />
        ) : (
          <header className="mb-8 flex flex-col gap-4 border-b border-slate-200 pb-6 sm:flex-row sm:items-start sm:justify-between">
            <div>
              <p className="text-sm font-medium text-teal-700">Editorial</p>
              <h1 className="mt-1 text-2xl font-semibold tracking-tight text-slate-900 sm:text-3xl">
                {pageTitle}
              </h1>
              {showHeaderDescription ? (
                <p className="mt-2 max-w-2xl text-sm text-slate-600">
                  Exibindo as 10 notícias mais recentes de cada fonte oficial,
                  ordenadas pela data de publicação no site (quando disponível).
                  Itens sem data na listagem vão ao fim, pela ordem da captura.
                  Pente-fino manual, sem IA.
                </p>
              ) : null}
            </div>
            {showMainNavRow ? (
              <div className="flex shrink-0 flex-wrap items-center justify-end gap-2 sm:gap-3">
                <Link
                  href="/"
                  className="inline-flex items-center justify-center rounded-md border border-slate-300 bg-white px-4 py-2.5 text-sm font-medium text-slate-700 shadow-sm transition-colors hover:bg-slate-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-400"
                >
                  Calendário
                </Link>
                <Link
                  href={mainNavSecondIsAdmin ? "/admin" : "/ronda-rss"}
                  className="inline-flex items-center justify-center rounded-md border border-slate-300 bg-white px-4 py-2.5 text-sm font-medium text-slate-700 shadow-sm transition-colors hover:bg-slate-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-400"
                >
                  {mainNavSecondIsAdmin ? "Admin" : "Radar de Pautas"}
                </Link>
                {showEscalaNavLink ? (
                  <Link
                    href="/escala/plantoes"
                    className="inline-flex items-center justify-center rounded-md border border-slate-400 bg-white px-4 py-2.5 text-sm font-medium text-slate-700 shadow-sm transition-colors hover:bg-slate-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-500"
                  >
                  Plantões
                  </Link>
                ) : null}
                <Link
                  href="/nova-pauta"
                  className="inline-flex items-center justify-center rounded-md bg-blue-600 px-4 py-2.5 text-sm font-medium text-white shadow-sm transition-colors hover:bg-blue-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
                >
                  Nova Pauta
                </Link>
              </div>
            ) : (
              <Link
                href="/"
                className="inline-flex shrink-0 items-center justify-center rounded-md border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 shadow-sm hover:bg-slate-50"
              >
                ← Painel de pautas
              </Link>
            )}
          </header>
        )}

        {tabMode && roundTabs.length > 0 ? (
          <div
            className={`mb-5 flex flex-wrap gap-2 border-b-[5px] border-viva-rule pb-4${showPautasAppHeader ? " mt-2" : ""}`}
            role="tablist"
            aria-label="Escolher ronda"
          >
            {roundTabs.map((t) => {
              const active = t.id === activeRoundId;
              return (
                <button
                  key={t.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setActiveRoundId(t.id)}
                  className={
                    active
                      ? "rounded-full border border-viva-green bg-viva-green px-4 py-1.5 text-sm font-bold text-white"
                      : "rounded-full border border-[#d4d4d4] bg-white px-4 py-1.5 text-sm font-medium text-black transition hover:border-viva-green hover:text-viva-green"
                  }
                >
                  {t.label}
                </button>
              );
            })}
          </div>
        ) : null}

        {((showAtualizarButton && !embedUrl && !customPanel) ||
          (!embedUrl && !customPanel && (enableTrendsSort || carregandoLista))) ? (
          <div className="mb-8 flex flex-wrap items-center gap-3">
            {showAtualizarButton && !embedUrl ? (
              <button
                type="button"
                disabled={carregandoLista}
                onClick={() => {
                  void (pushSnapshotOnAtualizar
                    ? capturarEAtualizar()
                    : atualizarRonda(true)
                  ).catch((e) => {
                    console.error("[RondaClient] atualizar (botão):", e);
                  });
                }}
                className="rounded-md bg-viva-green px-5 py-2.5 text-sm font-bold text-white transition hover:bg-viva-green-hover disabled:cursor-not-allowed disabled:opacity-60"
              >
                {carregandoLista
                  ? pushSnapshotOnAtualizar
                    ? "Capturando snapshot…"
                    : "Carregando..."
                  : atualizarLabel}
              </button>
            ) : carregandoLista ? (
              <p className="text-sm font-medium text-slate-500" aria-live="polite">
                Carregando snapshot…
              </p>
            ) : null}
            {!embedUrl && enableTrendsSort ? (
              <div
                className="inline-flex rounded-lg border border-slate-300 bg-white p-0.5 shadow-sm"
                role="group"
                aria-label="Ordenar Google Trends"
              >
                <button
                  type="button"
                  onClick={() => setTrendsSort("date")}
                  className={
                    trendsSort === "date"
                      ? "rounded-md bg-teal-50 px-3 py-2 text-xs font-semibold text-teal-900"
                      : "rounded-md px-3 py-2 text-xs font-medium text-slate-600 hover:bg-slate-50"
                  }
                >
                  Por data
                </button>
                <button
                  type="button"
                  onClick={() => setTrendsSort("volume")}
                  className={
                    trendsSort === "volume"
                      ? "rounded-md bg-teal-50 px-3 py-2 text-xs font-semibold text-teal-900"
                      : "rounded-md px-3 py-2 text-xs font-medium text-slate-600 hover:bg-slate-50"
                  }
                >
                  Por volume
                </button>
              </div>
            ) : null}
          </div>
        ) : null}

        {embedUrl ? (
          <div className="mb-6 flex flex-wrap items-center gap-3">
            <a
              href={embedUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center justify-center rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 shadow-sm transition hover:bg-slate-50"
            >
              Abrir {activeRoundTab?.label ?? "embed"} em nova aba
            </a>
            {!/^https?:\/\//i.test(embedUrl) ? (
              <p className="text-sm text-amber-800" role="status">
                URL do Discover inválida no ambiente (precisa ser http/https).
                Confira{" "}
                <code className="rounded bg-amber-50 px-1">
                  DISCOVER_MONITORING_EMBED_URL
                </code>
                .
              </p>
            ) : null}
          </div>
        ) : null}

        {erro && !customPanel ? (
          <div
            className="mb-6 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"
            role="alert"
          >
            {erro}
          </div>
        ) : null}

        {jaBuscou &&
          !carregandoLista &&
          !embedUrl &&
          !customPanel &&
          noticiasExibidas.length === 0 && (
            <p className="rounded-xl border border-dashed border-slate-300 bg-white/80 px-6 py-12 text-center text-sm text-slate-500">
              {activeRoundTab?.emptyLabel ??
                "Nenhuma notícia retornada pelos feeds."}
              {showAtualizarButton ? (
                <>
                  {" "}
                  Clique em <strong>{atualizarLabel}</strong> para tentar de novo.
                </>
              ) : (
                <> Recarregue a página para tentar de novo.</>
              )}
            </p>
          )}

        {embedUrl && /^https?:\/\//i.test(embedUrl) ? (
          <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
            <iframe
              title={activeRoundTab?.label ?? "Conteúdo incorporado"}
              src={embedUrl}
              className="h-[min(85vh,920px)] w-full border-0 bg-white"
              referrerPolicy="strict-origin-when-cross-origin"
            />
          </div>
        ) : null}

        {customPanel ? <AgendasMinistrosPanel /> : null}

        {!embedUrl && !customPanel && noticiasExibidas.length > 0 && (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
            {noticiasExibidas.map((n, i) => (
              <article
                key={`ronda-${i}-${n.link}`}
                className="flex flex-col rounded-lg border border-slate-200 bg-white p-4 shadow-sm"
              >
                <h2 className="text-sm font-semibold leading-snug text-slate-900">
                  {tituloEhLink ? (
                    <TruncatedHoverText
                      text={n.titulo}
                      className="line-clamp-3 block"
                    >
                      <a
                        href={n.link}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="block text-inherit transition hover:text-teal-700 hover:underline focus-visible:rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-500 focus-visible:ring-offset-2"
                      >
                        {n.titulo}
                      </a>
                    </TruncatedHoverText>
                  ) : (
                    <TruncatedHoverText
                      text={n.titulo}
                      className="line-clamp-3"
                    />
                  )}
                </h2>
                {n.destaque ? (
                  <p className="mt-2 inline-flex w-fit rounded-md bg-amber-50 px-2 py-0.5 text-xs font-semibold text-amber-900 ring-1 ring-inset ring-amber-200">
                    {n.destaque}
                  </p>
                ) : null}
                <div className="mt-2 flex items-center gap-2">
                  <FonteLogo fonte={n.fonte} />
                  <p className="text-xs font-medium text-teal-800">{n.fonte}</p>
                </div>
                <p className="mt-1 text-xs text-slate-600">
                  {formatPublicadoNoSite(n.publicado_em)}
                </p>
                <p className="mt-0.5 text-[11px] text-slate-400">
                  Na lista: {formatRelativePast(n.data_publicacao)}
                </p>
                {!tituloEhLink && (
                  <div className="mt-3">
                    <a
                      href={n.link}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex w-full items-center justify-center rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50"
                    >
                      Ler Matéria
                    </a>
                  </div>
                )}
              </article>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

export type { RondaRoundTab };

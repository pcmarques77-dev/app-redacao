"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useCallback } from "react";
import logoVivaV2 from "@/assets/logo-viva-v2.svg";
import {
  CALENDARIO_PAUTAS_PATH,
  clearDashboardCalStorage,
  dispatchDashboardHomeEvent,
} from "@/lib/dashboard-home";

export type PautasHeaderSession = {
  userId: string;
  email: string;
  nome: string | null;
  canManageEscala: boolean;
};

/**
 * Cabeçalho do calendário geral (logo centralizada Viva V2, cadastro à esquerda, + Nova Pauta à direita,
 * e subnav horizontal #ededed com Calendário, Radar de Pautas, Últimas, Produção*, Plantões*, Admin).
 * *Produção e Plantões só para Editor/super admin.
 * Sessão vem do servidor (sem fetch no cliente) para a nav já nascer no HTML.
 */
export function PautasAppHeader({
  session,
}: {
  session: PautasHeaderSession | null;
}) {
  const pathname = usePathname();
  const router = useRouter();

  const logoVivaSrc =
    typeof logoVivaV2 === "string" ? logoVivaV2 : logoVivaV2.src;

  const onCalendario = pathname === CALENDARIO_PAUTAS_PATH;
  const onRadar = pathname.startsWith("/ronda-rss");
  const onUltimas = pathname.startsWith("/ultimas");
  const onPlantoes = pathname.startsWith("/escala/plantoes");
  const onProducao = pathname.startsWith("/producao");
  const onAdmin = pathname.startsWith("/admin");
  const onNovaPauta = pathname.startsWith("/nova-pauta");

  const handleCalendarioHomeClick = useCallback(
    (e: React.MouseEvent<HTMLAnchorElement>) => {
      if (pathname !== CALENDARIO_PAUTAS_PATH) return;
      e.preventDefault();
      clearDashboardCalStorage();
      dispatchDashboardHomeEvent();
      window.scrollTo({ top: 0, behavior: "smooth" });
      router.refresh();
    },
    [pathname, router]
  );

  const subnavBase =
    "inline-flex items-center justify-center border-b-2 px-1 py-1.5 text-sm sm:text-base transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-viva-green";
  const subnavInactive = `${subnavBase} border-transparent font-medium text-black hover:border-viva-green hover:text-viva-green`;
  const subnavActive = `${subnavBase} border-viva-green font-bold text-viva-green`;

  return (
    <div className="mb-6">
      <header className="-mx-4 bg-white px-4 pb-5 pt-2 sm:-mx-6 sm:px-6 lg:-mx-8 lg:px-8">
        <div className="mx-auto grid max-w-page grid-cols-1 items-center gap-4 md:grid-cols-3">
          <div className="flex justify-center md:justify-start">
            {session ? (
              <Link
                href={`/admin?editar=${encodeURIComponent(session.userId)}`}
                className="inline-flex items-center gap-2 rounded-md bg-[#f5f5f5] px-3 py-1.5 text-xs font-medium text-black transition-colors hover:bg-viva-green-tint hover:text-viva-green focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-viva-green sm:text-sm"
              >
                <span
                  className="inline-block h-2 w-2 shrink-0 rounded-full bg-viva-green"
                  aria-hidden
                />
                <span>
                  {(session.nome ?? "").trim() || session.email || "Meu cadastro"}
                </span>
              </Link>
            ) : null}
          </div>

          <div className="flex justify-center">
            <h1 className="m-0">
              <Link
                href={CALENDARIO_PAUTAS_PATH}
                onClick={handleCalendarioHomeClick}
                aria-label="Ir para o Calendário de pautas"
                className="inline-block max-w-full cursor-pointer rounded-sm transition-opacity hover:opacity-90 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-viva-green"
              >
                {/* eslint-disable-next-line @next/next/no-img-element -- SVG vetorial oficial do header V2 */}
                <img
                  src={logoVivaSrc}
                  alt="Portal Viva"
                  width={395}
                  height={62}
                  className="h-10 w-auto max-w-[min(100%,18rem)] object-contain sm:h-12 sm:max-w-[22rem]"
                />
              </Link>
            </h1>
          </div>

          <div className="flex justify-center md:justify-end">
            <Link
              href="/nova-pauta"
              className={
                onNovaPauta
                  ? "inline-flex items-center justify-center rounded-md border-2 border-viva-green-hover bg-viva-green-hover px-4 py-2 text-sm font-bold text-white shadow-sm ring-2 ring-viva-green/40 ring-offset-2 ring-offset-white transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-viva-green"
                  : "inline-flex items-center justify-center rounded-md border-2 border-viva-green bg-viva-green px-4 py-2 text-sm font-bold text-white shadow-sm transition-colors hover:border-viva-green-hover hover:bg-viva-green-hover focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-viva-green"
              }
              aria-current={onNovaPauta ? "page" : undefined}
            >
              + Nova Pauta
            </Link>
          </div>
        </div>
      </header>

      <nav
        aria-label="Navegação principal"
        className="-mx-4 border-y border-viva-rule bg-viva-subnav px-4 py-2 sm:-mx-6 sm:px-6 lg:-mx-8 lg:px-8"
      >
        <div className="mx-auto flex flex-wrap items-center justify-center gap-x-6 gap-y-2 sm:gap-x-10 lg:gap-x-12">
          <Link
            href={CALENDARIO_PAUTAS_PATH}
            onClick={handleCalendarioHomeClick}
            className={onCalendario ? subnavActive : subnavInactive}
            aria-current={onCalendario ? "page" : undefined}
          >
            Calendário
          </Link>
          <Link
            href="/ronda-rss"
            className={onRadar ? subnavActive : subnavInactive}
            aria-current={onRadar ? "page" : undefined}
          >
            Radar de Pautas
          </Link>
          <Link
            href="/ultimas"
            className={onUltimas ? subnavActive : subnavInactive}
            aria-current={onUltimas ? "page" : undefined}
          >
            Últimas
          </Link>
          {session?.canManageEscala ? (
            <>
              <Link
                href="/producao"
                className={onProducao ? subnavActive : subnavInactive}
                aria-current={onProducao ? "page" : undefined}
              >
                Produção
              </Link>
              <Link
                href="/escala/plantoes"
                className={onPlantoes ? subnavActive : subnavInactive}
                aria-current={onPlantoes ? "page" : undefined}
              >
                Plantões
              </Link>
            </>
          ) : null}
          <Link
            href="/admin"
            className={onAdmin ? subnavActive : subnavInactive}
            aria-current={onAdmin ? "page" : undefined}
          >
            Admin
          </Link>
        </div>
      </nav>
    </div>
  );
}

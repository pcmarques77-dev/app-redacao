import { Suspense } from "react";
import { UltimasIndex } from "@/components/UltimasIndex";
import { PautasAppHeader } from "@/components/PautasAppHeader";
import { loadPautasHeaderSession } from "@/components/PautasAppHeaderServer";
import { atualizarUltimasViva } from "@/lib/viva-ultimas";

export const dynamic = "force-dynamic";
export const fetchCache = "force-no-store";
export const maxDuration = 60;

export const metadata = {
  title: "Últimas",
};

function UltimasCarregando() {
  return (
    <p
      className="rounded-lg border border-slate-200 bg-white px-6 py-12 text-center text-sm text-slate-600 shadow-sm"
      role="status"
    >
      Lendo as reportagens publicadas no Viva…
    </p>
  );
}

async function UltimasConteudo() {
  const res = await atualizarUltimasViva();
  if (!res.ok) {
    return (
      <p
        className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"
        role="alert"
      >
        {res.error}
      </p>
    );
  }

  return (
    <UltimasIndex
      itens={res.itens}
      editorias={res.editorias}
      atualizadoEm={res.atualizadoEm}
      avisos={res.avisos}
    />
  );
}

export default async function UltimasPage() {
  const headerSession = await loadPautasHeaderSession();

  return (
    <main className="min-h-screen bg-white">
      <div className="mx-auto max-w-page px-4 py-10 sm:px-6 lg:px-8">
        <PautasAppHeader session={headerSession} />
        <div className="mt-2 max-w-5xl">
          <div className="mb-1 flex items-center gap-3">
            <span className="viva-chapeu-line" aria-hidden />
            <span className="text-sm font-medium uppercase tracking-wide text-viva-green">
              Portal Viva · Publicações
            </span>
          </div>
          <h1 className="text-3xl font-black tracking-tight text-black">
            Últimas
          </h1>
          <hr className="viva-rule my-5" />
          <div>
            <Suspense fallback={<UltimasCarregando />}>
              <UltimasConteudo />
            </Suspense>
          </div>
        </div>
      </div>
    </main>
  );
}

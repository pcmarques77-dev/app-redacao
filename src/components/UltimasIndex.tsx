"use client";

import { useMemo, useState } from "react";
import type { UltimaReportagem } from "@/lib/viva-ultimas";

const FUSO = "America/Sao_Paulo";

function normalizarBusca(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

function chaveDia(iso: string): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: FUSO,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(iso));
}

function deslocarChaveDia(chave: string, dias: number): string {
  const [ano, mes, dia] = chave.split("-").map(Number);
  const data = new Date(Date.UTC(ano, mes - 1, dia + dias, 15, 0, 0));
  return chaveDia(data.toISOString());
}

function capitalizar(value: string): string {
  return value ? value.charAt(0).toUpperCase() + value.slice(1) : value;
}

function rotuloDia(chave: string, hoje: string): string {
  const [ano, mes, dia] = chave.split("-").map(Number);
  const data = new Date(Date.UTC(ano, mes - 1, dia, 15, 0, 0));
  const calendario = new Intl.DateTimeFormat("pt-BR", {
    timeZone: FUSO,
    day: "numeric",
    month: "long",
  }).format(data);
  if (chave === hoje) return `Hoje, ${calendario}`;
  if (chave === deslocarChaveDia(hoje, -1)) return `Ontem, ${calendario}`;
  const semana = new Intl.DateTimeFormat("pt-BR", {
    timeZone: FUSO,
    weekday: "long",
  }).format(data);
  return `${capitalizar(semana)}, ${calendario}`;
}

function horaPublicacao(iso: string): string {
  const partes = new Intl.DateTimeFormat("pt-BR", {
    timeZone: FUSO,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date(iso));
  const hora = partes.find((parte) => parte.type === "hour")?.value ?? "00";
  const minuto = partes.find((parte) => parte.type === "minute")?.value ?? "00";
  return `${hora}h${minuto}`;
}

function horaAtualizacao(iso: string): string {
  return new Intl.DateTimeFormat("pt-BR", {
    timeZone: FUSO,
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(iso));
}

function rotuloAtualizacao(iso: string, hoje: string): string {
  const hora = horaAtualizacao(iso);
  const dia = chaveDia(iso);
  if (dia === hoje) return `atualizado às ${hora}`;
  const [, mes, data] = dia.split("-");
  return `atualizado em ${data}/${mes} às ${hora}`;
}

export function UltimasIndex({
  itens,
  editorias,
  atualizadoEm,
  avisos,
}: {
  itens: UltimaReportagem[];
  editorias: string[];
  atualizadoEm: string;
  avisos: string[];
}) {
  const [editoriaAtiva, setEditoriaAtiva] = useState<string | null>(null);
  const [busca, setBusca] = useState("");
  const hoje = chaveDia(new Date().toISOString());
  const consulta = normalizarBusca(busca.trim());

  const filtradas = useMemo(() => {
    return itens.filter((item) => {
      if (editoriaAtiva && item.editoria !== editoriaAtiva) return false;
      if (!consulta) return true;
      const alvo = normalizarBusca(
        [item.titulo, item.subtitulo ?? "", item.autor ?? "", item.editoria].join(
          " "
        )
      );
      return alvo.includes(consulta);
    });
  }, [consulta, editoriaAtiva, itens]);

  const grupos = useMemo(() => {
    const mapa = new Map<string, UltimaReportagem[]>();
    for (const item of filtradas) {
      const chave = chaveDia(item.publicadoEm);
      const lista = mapa.get(chave);
      if (lista) lista.push(item);
      else mapa.set(chave, [item]);
    }
    return [...mapa.entries()];
  }, [filtradas]);

  const chipBase =
    "rounded-full border px-3 py-1 text-xs font-semibold transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-viva-green";

  return (
    <div>
      {avisos.length > 0 ? (
        <p
          className="mb-4 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-950"
          role="status"
        >
          {avisos.join(" ")}
        </p>
      ) : null}

      <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <p className="text-sm text-slate-600">
          <span className="font-semibold text-slate-900">{filtradas.length}</span>{" "}
          {filtradas.length === 1 ? "reportagem" : "reportagens"}
          {editoriaAtiva || consulta ? " neste filtro" : " nos últimos 2 dias"}
          <span className="text-slate-400">
            {" "}
            · {rotuloAtualizacao(atualizadoEm, hoje)}
          </span>
        </p>
        <label className="block w-full sm:max-w-xs">
          <span className="sr-only">Buscar reportagem</span>
          <input
            type="search"
            value={busca}
            onChange={(event) => setBusca(event.target.value)}
            placeholder="Buscar título ou repórter"
            autoComplete="off"
            className="w-full rounded-md border border-[#cccccc] bg-white px-3 py-2 text-sm text-black placeholder:text-[#6b6b6b] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-viva-green"
          />
        </label>
      </div>

      <div
        className="mb-5 flex flex-wrap gap-2"
        role="group"
        aria-label="Filtrar por editoria"
      >
        <button
          type="button"
          aria-pressed={editoriaAtiva === null}
          onClick={() => setEditoriaAtiva(null)}
          className={
            editoriaAtiva === null
              ? `${chipBase} border-viva-green bg-viva-green text-white`
              : `${chipBase} border-[#d9d9d9] bg-white text-black hover:border-viva-green hover:text-viva-green`
          }
        >
          Todas
        </button>
        {editorias.map((editoria) => {
          const ativa = editoriaAtiva === editoria;
          return (
            <button
              key={editoria}
              type="button"
              aria-pressed={ativa}
              onClick={() => setEditoriaAtiva(ativa ? null : editoria)}
              className={
                ativa
                  ? `${chipBase} border-viva-green bg-viva-green text-white`
                  : `${chipBase} border-[#d9d9d9] bg-white text-black hover:border-viva-green hover:text-viva-green`
              }
            >
              {editoria}
            </button>
          );
        })}
      </div>

      {grupos.length === 0 ? (
        <p className="rounded-md border border-dashed border-viva-rule bg-white px-6 py-12 text-center text-sm text-[#6b6b6b]">
          Nenhuma reportagem com esse filtro.
        </p>
      ) : (
        <div className="border-t border-viva-rule bg-white">
          {grupos.map(([chave, reportagens]) => (
            <section key={chave} aria-labelledby={`dia-${chave}`}>
              <h2
                id={`dia-${chave}`}
                className="sticky top-0 z-10 flex items-center justify-between border-b-[5px] border-viva-rule bg-[#fafafa] px-2 py-3 text-base font-black text-black"
              >
                <span>{rotuloDia(chave, hoje)}</span>
                <span className="text-xs font-bold text-viva-green">
                  {reportagens.length}{" "}
                  {reportagens.length === 1 ? "reportagem" : "reportagens"}
                </span>
              </h2>
              <ul>
                {reportagens.map((item) => (
                  <li
                    key={item.link}
                    className="border-b border-viva-rule px-2 py-4 transition-colors hover:bg-viva-green-tint last:border-b-0"
                  >
                    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                      <time
                        dateTime={item.publicadoEm}
                        className="text-xs font-bold tabular-nums text-viva-green"
                      >
                        {horaPublicacao(item.publicadoEm)}
                      </time>
                      <span className="text-xs font-bold uppercase tracking-wide text-viva-green">
                        {item.editoria}
                      </span>
                      {item.autor ? (
                        <span className="text-xs text-[#6b6b6b]">Por {item.autor}</span>
                      ) : null}
                    </div>
                    <a
                      href={item.link}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="mt-1 block text-lg font-black leading-snug text-black underline-offset-2 hover:text-viva-green hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-viva-green"
                    >
                      {item.titulo}
                    </a>
                    {item.subtitulo ? (
                      <p className="mt-1 text-sm leading-relaxed text-[#444]">
                        {item.subtitulo}
                      </p>
                    ) : null}
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}

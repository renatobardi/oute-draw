// Que tipo de arquivo é este? O do draw.io e o PlantUML vêm por aqui; `.draw` e `.excalidraw`
// seguem pelo leitor de sempre (`engine/draw.ts`).

import { isPlantUml } from "../dsl/plantuml.ts";
import { DRAWIO_LIMITS, isPng, readDrawio } from "./drawio-read.ts";
import { importPage, type Imported } from "./drawio-import.ts";

export type Foreign = { kind: "drawio"; pages: Imported[] } | { kind: "plantuml"; source: string };

const PAYLOAD = /^[A-Za-z0-9+/\s]{64,}={0,2}\s*$/;

/** `null`: não é um formato de fora; quem chama lê como desenho. */
export const readForeign = async (file: Blob): Promise<Foreign | null> => {
  const head = new Uint8Array(await file.slice(0, 4096).arrayBuffer());
  const start = new TextDecoder().decode(head).trimStart();
  if (start.startsWith("{") || start.startsWith("[")) return null;
  const png = isPng(head);
  const xml = start.startsWith("<");
  if (!png && !xml && isPlantUml(start)) return { kind: "plantuml", source: (await file.slice(0, 100_000).text()).replace(/^﻿/, "") };
  // Os primeiros bytes de um conteúdo compactado são só base64 (cortados no meio, sem o `=`).
  if (!png && !xml && !PAYLOAD.test(start.slice(0, 1024))) return null;
  // O teto vale antes de o arquivo ir para a memória.
  if (file.size > DRAWIO_LIMITS.bytes) throw new Error("Não foi possível abrir o arquivo: arquivo grande demais.");
  const pages = await readDrawio(new Uint8Array(await file.arrayBuffer()));
  return { kind: "drawio", pages: pages.map(importPage) };
};

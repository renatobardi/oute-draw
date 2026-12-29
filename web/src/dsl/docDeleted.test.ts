// Apagar a peça que guarda o documento do diagrama (#599): o código continua com o tipo e o estilo.
import assert from "node:assert/strict";
import { test } from "node:test";

import { toSceneElement } from "../engine/draw.ts";
import { compileDiagram } from "./compile.ts";
import { readDoc } from "./decompile.ts";
import type { SceneElement } from "./decompile.ts";
import { codeFromScene, parseCode, styleFromScene } from "./index.ts";

type El = SceneElement & Record<string, any>;
const scene = async (source: string) => {
  const r = parseCode(source);
  assert.deepEqual(r.errors, [], source);
  return (await compileDiagram(r.diagram, source)).elements.map(toSceneElement) as unknown as El[];
};
/** Apaga só o elemento que guarda o documento (o que o editor faz com a moldura ou o nó, sem tirar o resto). */
const withoutHolder = (els: El[]) => {
  const holder = readDoc(els)!.el;
  return els.map((e) => (e === holder ? ({ ...e, isDeleted: true } as El) : e));
};

const RAIA = 'raia\ngrupo "F1" {\n  p "Passo"\n}\ngrupo "F2" {\n  q "Outro"\n  r "R"\n}\np > q\nq > r\n';
const FLUXO = 'estilo { direcao: baixo, acabamento: esboco }\na "A"\nb "B"\nc "C"\na > b\nb > c\n';

test("raia com a moldura da primeira faixa apagada continua raia", async () => {
  const els = await scene(RAIA);
  const gone = withoutHolder(els);
  assert.ok(gone.some((e) => e.isDeleted));
  assert.match(codeFromScene(gone)!, /^raia\n/);
});

test("fluxo com o primeiro nó apagado mantém a linha estilo e o painel o mesmo estilo", async () => {
  const els = await scene(FLUXO);
  const gone = withoutHolder(els);
  assert.ok(gone.some((e) => e.isDeleted));
  assert.match(codeFromScene(gone)!, /^estilo direcao: baixo, acabamento: esboco\n/);
  assert.deepEqual(styleFromScene(gone), styleFromScene(els));
});

test("com um elemento vivo e outro apagado, vale o vivo", async () => {
  const els = await scene(FLUXO);
  const doc = readDoc(els)!;
  const dead = { ...doc.el, id: "x", isDeleted: true, updated: 9 } as El;
  assert.equal(readDoc([dead, ...els])!.el.isDeleted ?? false, false);
  assert.equal(readDoc([...els, dead])!.el.isDeleted ?? false, false);
});

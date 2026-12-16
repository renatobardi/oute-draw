import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { placeTexts } from "./textStyle.ts";

type El = { id: string; type: string; x: number; y: number; width: number; height: number; containerId?: string | null; boundElements?: { id: string; type: string }[] | null };

const run = (scene: El[], measured: [string, { type: string; x: number; y: number; width: number; height: number }][]) => {
  const calls: unknown[][] = [];
  let shown: El[] = [];
  placeTexts(scene, scene.filter((el) => el.type === "text"), new Map(measured), {
    patch: (el, update) => ({ ...el, ...update }),
    show: (elements, capture) => {
      shown = elements;
      calls.push(["show", capture]);
    },
    rebind: (ids, capture) => calls.push(["rebind", ids, capture]),
    capture: { now: "agora", later: "depois" },
  });
  return { calls, get: (id: string) => shown.find((el) => el.id === id)! };
};

const box = (id: string, type: string, x: number, y: number, width: number, height: number) => ({ id, type, x, y, width, height });

test("o rótulo de seta remedido continua centrado no meio da linha", () => {
  const arrow = box("seta", "arrow", 565, 130, 230, 0);
  const label = { ...box("rotulo", "text", 656, 120, 48, 20), containerId: "seta" };
  // A medida vem com o canto antigo: sem centralizar, o rótulo ficaria 7,5 px abaixo.
  const out = run([arrow, label], [["rotulo", box("", "text", 656, 120, 84, 35)]]);
  const { x, y, width, height } = out.get("rotulo");
  assert.deepEqual([x + width / 2, y + height / 2], [680, 130]);
});

test("a forma que cresce com o texto pede o recálculo das setas, depois da cena nova", () => {
  const shape = { ...box("forma", "rectangle", 0, 0, 160, 60), boundElements: [{ id: "seta", type: "arrow" }] };
  const text = { ...box("texto", "text", 50, 20, 60, 20), containerId: "forma" };
  const out = run([shape, text], [["texto", box("", "text", 50, 20, 120, 100)]]);
  assert.equal(out.get("forma").height, 110);
  assert.deepEqual(out.calls, [["show", "depois"], ["rebind", ["forma"], "agora"]]);
});

test("sem forma que cresça, o passo do desfazer fecha na cena nova", () => {
  const out = run([box("solto", "text", 10, 10, 60, 20)], [["solto", box("", "text", 12, 14, 80, 30)]]);
  assert.deepEqual([out.get("solto").x, out.get("solto").y], [12, 14]);
  assert.deepEqual(out.calls, [["show", "agora"], ["rebind", [], "agora"]]);
});

test("texto sem medida fica como está", () => {
  const solto = box("solto", "text", 10, 10, 60, 20);
  assert.equal(run([solto], []).get("solto"), solto);
});

// O adaptador não roda no Node: o teste confere que o controle de tamanho passa por aqui, com o recálculo de verdade.
test("o controle de tamanho do adaptador usa placeTexts com rebindArrows", () => {
  const code = readFileSync(new URL("./excalidraw.tsx", import.meta.url), "utf8");
  const start = code.indexOf("const setTextStyle = async");
  assert.ok(start > 0);
  const body = code.slice(start, code.indexOf("\n  };\n", start));
  assert.match(body, /placeTexts\(/);
  assert.match(body, /rebind: rebindArrows,/);
});

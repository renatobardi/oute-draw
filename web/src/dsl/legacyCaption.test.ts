// Desenho salvo antes do PR #134 (#136): a legenda do nó abre em contraste AA nos dois temas, e o
// que está em `#69625d` sem ser legenda (rótulo de conexão, texto solto) não muda.
import assert from "node:assert/strict";
import { test } from "node:test";

import { darkColor } from "../engine/dark.ts";
import { toSceneElement } from "../engine/draw.ts";
import { CAPTION, MUTED, PAPER, ROLE_COLORS } from "./colors.ts";
import { compileDiagram } from "./compile.ts";
import { iconNode } from "./iconNode.ts";
import { migrateLegacyCaptions } from "./legacyCaption.ts";
import { parseCode } from "./index.ts";
import { loadBrands } from "./packs.ts";

await loadBrands();

type El = Record<string, any>;

const SOURCE = `grupo "G" papel: servico {
  a [icone: cubo, legenda: primeira]
  b "Caixa" [legenda: segunda]
}
a > b : rótulo`;

const saved = async (): Promise<El[]> => {
  const { elements } = await compileDiagram(parseCode(SOURCE).diagram, SOURCE);
  return elements.map(toSceneElement) as El[];
};
const kind = (e: El) => e.customData?.dsl?.k;
/** Como o PR #134 deixou gravado antes: a legenda em `MUTED`. */
const asBefore134 = (els: El[]) => els.map((e) => (kind(e) === "ncaption" ? { ...e, strokeColor: MUTED } : e));

const rgb = (hex: string): number[] => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
const lum = (c: number[]) => {
  const [r, g, b] = c.map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const ratio = (a: string, b: string) => {
  const [hi, lo] = [lum(rgb(a)), lum(rgb(b))].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};
/** Fundos sob a legenda: o papel e o preenchimento suave de cada papel, nos dois temas. */
const backs = (paint: (c: string) => string) => [PAPER, ...Object.values(ROLE_COLORS).map((r) => r.soft)].map(paint);

test("legenda salva antes do #134 abre com contraste AA no claro e no escuro", async () => {
  const before = asBefore134(await saved());
  const captions = before.filter((e) => kind(e) === "ncaption");
  assert.equal(captions.length, 2);
  for (const e of captions) assert.equal(e.strokeColor, MUTED);

  const opened = migrateLegacyCaptions(before);
  for (const e of opened.filter((x) => kind(x) === "ncaption")) {
    assert.equal(e.strokeColor, CAPTION);
    for (const [theme, paint] of [["claro", (c: string) => c], ["escuro", darkColor]] as const) {
      for (const back of backs(paint)) {
        const r = ratio(paint(e.strokeColor), back);
        assert.ok(r >= 4.5, `${theme} ${back}: ${r.toFixed(2)}`);
      }
    }
  }
});

test("o que está em #69625d e não é legenda não muda", async () => {
  const before = asBefore134(await saved());
  const label = before.find((e) => kind(e) === "elabel")!;
  assert.equal(label.strokeColor, MUTED);
  const loose = { id: "solto", type: "text", strokeColor: MUTED, fontSize: 11, groupIds: [], customData: undefined };
  const opened = migrateLegacyCaptions([...before, loose]);
  for (const e of before.filter((x) => kind(x) !== "ncaption")) assert.strictEqual(opened.find((o) => o.id === e.id), e, e.id);
  assert.strictEqual(opened.find((o) => o.id === "solto"), loose);
  assert.equal(opened.find((o) => kind(o) === "elabel")!.strokeColor, MUTED);
});

test("nó-ícone posto à mão: a legenda antiga migra, o nome e o texto solto não", () => {
  let n = 0;
  const node = iconNode({ icon: "si:docker", name: "Nome", caption: "legenda", cx: 0, cy: 0, id: () => `i${n++}` });
  assert.ok(node);
  const els = node.elements.map((e) => ({ ...e }) as El);
  const caption = els.find((e) => e.type === "text" && e.fontSize === 11)!;
  assert.equal(caption.strokeColor, CAPTION);
  const old = els.map((e) => (e === caption ? { ...e, strokeColor: MUTED } : e));
  const loose = { id: "solto", type: "text", strokeColor: MUTED, fontSize: 11, groupIds: ["outro"] };
  const opened = migrateLegacyCaptions([...old, loose]);
  assert.equal(opened.find((e) => e.id === caption.id)!.strokeColor, CAPTION);
  assert.strictEqual(opened.find((e) => e.id === "solto"), loose);
  assert.equal(opened.filter((e) => e.strokeColor === MUTED).length, 1);
});

test("sem legenda antiga devolve a mesma lista; migrar de novo não muda nada", async () => {
  const now = await saved();
  assert.strictEqual(migrateLegacyCaptions(now), now);
  const once = migrateLegacyCaptions(asBefore134(now));
  assert.strictEqual(migrateLegacyCaptions(once), once);
});

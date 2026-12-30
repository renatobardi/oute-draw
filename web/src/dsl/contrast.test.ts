// Estilo "Alto contraste" (#425): paleta embutida própria. Texto com 7:1 e traço com 4,5:1 nos dois temas,
// papel distinguível sem cor (traço e trama), nada se move, o código não leva a paleta, e o desenho
// salvo antes (sem paleta, ou com a do "Padrão do Draw") abre igual.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { darkColor } from "../engine/dark.ts";
import { toSceneElement } from "../engine/draw.ts";
import { CONNECTOR, CONTRAST_COLORS, CONTRAST_PATTERNS, INK, PAPER, ROLE_COLORS } from "./colors.ts";
import { compileDiagram } from "./compile.ts";
import type { SceneElement } from "./decompile.ts";
import { CONTRAST_PALETTE, ROLES, STYLE_PRESETS, codeFromScene, parseCode, restyleScene, styleFromScene, type StyleChange } from "./index.ts";

type El = SceneElement & Record<string, any>;

const SOURCE = readFileSync(new URL("../../test/fixtures/arquitetura.dsl", import.meta.url), "utf8");
const scene = async (source: string): Promise<El[]> => {
  const { elements } = await compileDiagram(parseCode(source).diagram, source);
  return elements.map(toSceneElement) as unknown as El[];
};
const apply = (elements: El[], change: StyleChange) => {
  const { patches } = restyleScene(elements, change);
  return elements.map((e) => ({ ...e, ...patches.get(e.id) })) as El[];
};
const kind = (e: El) => (e.customData?.dsl as { k?: string } | undefined)?.k;
const anchors = (elements: El[]) => elements.filter((e) => ["node", "group", "gpill", "gname", "icon"].includes(kind(e) ?? "")).map((e) => [e.id, e.x, e.y, e.width, e.height]);
/** Tudo o que a paleta pinta, por elemento. */
const look = (elements: El[]) => elements.map((e) => [e.id, e.strokeColor, e.backgroundColor, e.strokeWidth, e.strokeStyle, e.fillStyle, e.roughness, e.fileId]);

// ---------------------------------------------------------------- contraste (WCAG)

const channel = (hex: string, i: number) => {
  const c = parseInt(hex.slice(1 + 2 * i, 3 + 2 * i), 16) / 255;
  return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
};
const luminance = (hex: string) => 0.2126 * channel(hex, 0) + 0.7152 * channel(hex, 1) + 0.0722 * channel(hex, 2);
const ratio = (a: string, b: string) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};
const six = (c: string) => c.slice(0, 7);

const THEMES = { claro: (c: string) => c, escuro: (c: string) => six(darkColor(c)) } as const;

test("a paleta tem texto com 7:1 e traço com 4,5:1 contra o papel e contra o preenchimento, nos dois temas", () => {
  for (const [theme, paint] of Object.entries(THEMES)) {
    const paper = paint(PAPER);
    const text = paint(INK);
    for (const role of ROLES) {
      const { stroke, soft, ink } = CONTRAST_COLORS[role];
      const at = `${role} (${theme})`;
      assert.ok(ratio(text, paint(soft)) >= 7, `${at}: texto sobre o preenchimento ${ratio(text, paint(soft)).toFixed(2)}`);
      assert.ok(ratio(text, paper) >= 7, `${at}: texto sobre o papel`);
      assert.ok(ratio(paint(ink), paper) >= 7, `${at}: nome do grupo sobre o papel ${ratio(paint(ink), paper).toFixed(2)}`);
      assert.ok(ratio(paint(stroke), paper) >= 4.5, `${at}: traço sobre o papel ${ratio(paint(stroke), paper).toFixed(2)}`);
      assert.ok(ratio(paint(stroke), paint(soft)) >= 4.5, `${at}: traço sobre o preenchimento ${ratio(paint(stroke), paint(soft)).toFixed(2)}`);
    }
  }
});

test("a paleta embutida é a que o desenho pinta, e o texto do papel é o traço", () => {
  for (const role of ROLES) {
    assert.deepEqual(
      { stroke: CONTRAST_PALETTE[role].stroke, soft: CONTRAST_PALETTE[role].soft },
      { stroke: CONTRAST_COLORS[role].stroke, soft: CONTRAST_COLORS[role].soft },
    );
    assert.equal(CONTRAST_COLORS[role].ink, CONTRAST_COLORS[role].stroke);
  }
});

test("no desenho pintado: todo texto tem 7:1 sobre o que está atrás, e todo traço 4,5:1, nos dois temas", async () => {
  const painted = apply(await scene(SOURCE), { style: { palette: "contraste" } });
  const byId = new Map(painted.map((e) => [e.id, e]));
  const roles = new Set<string>();
  for (const [theme, paint] of Object.entries(THEMES)) {
    const paper = paint(PAPER);
    for (const e of painted) {
      const k = kind(e);
      if (e.type === "text") {
        // Atrás do texto: o preenchimento do quadrado que o contém, senão o do nó dele (legenda), senão o papel.
        const owner = (typeof e.containerId === "string" && byId.get(e.containerId)) || undefined;
        const behind = owner && owner.backgroundColor !== "transparent" ? paint(owner.backgroundColor) : paper;
        assert.ok(ratio(paint(e.strokeColor), behind) >= 7, `${theme}: texto ${e.id} (${k}) ${e.strokeColor} ${ratio(paint(e.strokeColor), behind).toFixed(2)}`);
      }
      if (k === "node" || k === "group") {
        assert.ok(ratio(paint(six(e.strokeColor)), paper) >= 4.5, `${theme}: traço de ${e.id}`);
        if (e.backgroundColor !== "transparent") assert.ok(ratio(paint(six(e.strokeColor)), paint(e.backgroundColor)) >= 4.5, `${theme}: traço de ${e.id} sobre o preenchimento`);
        assert.equal(e.strokeColor.length, 7, `${e.id}: traço cheio, sem transparência`);
      }
      if (e.type === "arrow" && (k === "edge" || k === "msg")) assert.ok(ratio(paint(six(e.strokeColor)), paper) >= 4.5, `${theme}: seta ${e.id} ${e.strokeColor}`);
      if (k === "node") roles.add(String(e.customData?.role ?? (e.customData?.dsl as any)?.eff));
    }
  }
  assert.ok(roles.size >= 3, "o desenho de teste usa vários papéis");
});

// ---------------------------------------------------------------- sem depender da cor

test("cada papel tem traço e trama próprios: nenhum par se repete, e há as três tramas e os três traços", () => {
  const pairs = ROLES.map((r) => `${CONTRAST_PATTERNS[r].strokeStyle}/${CONTRAST_PATTERNS[r].fillStyle}`);
  assert.equal(new Set(pairs).size, ROLES.length, pairs.join(" "));
  assert.deepEqual([...new Set(ROLES.map((r) => CONTRAST_PATTERNS[r].strokeStyle))].sort(), ["dashed", "dotted", "solid"]);
  assert.deepEqual([...new Set(ROLES.map((r) => CONTRAST_PATTERNS[r].fillStyle))].sort(), ["cross-hatch", "hachure", "solid"]);
});

test("no desenho, o nó leva o traço e a trama do papel dele, e o grupo, o traço", async () => {
  const painted = apply(await scene(SOURCE), { style: { palette: "contraste" } });
  const seen = new Map<string, string>();
  for (const e of painted) {
    const k = kind(e);
    if (k !== "node" && k !== "group") continue;
    const role = (e.customData?.role ?? (e.customData?.dsl as any)?.eff) as keyof typeof CONTRAST_PATTERNS;
    assert.equal(e.strokeStyle, CONTRAST_PATTERNS[role].strokeStyle, `${e.id} (${role})`);
    assert.equal(e.fillStyle, k === "node" ? CONTRAST_PATTERNS[role].fillStyle : "solid", `${e.id} (${role})`);
    assert.equal(e.strokeWidth, 2, e.id);
    if (k === "node") seen.set(role, `${e.strokeStyle}/${e.fillStyle}`);
  }
  assert.equal(new Set(seen.values()).size, seen.size, "papéis diferentes, aparências diferentes");
});

// ---------------------------------------------------------------- nada se move, código e salvo antes

test("pintar com o Alto contraste não move nem redimensiona nada, e o código não leva a paleta", async () => {
  const before = await scene(SOURCE);
  const painted = apply(before, { style: { palette: "contraste" } });
  assert.deepEqual(anchors(painted), anchors(before));
  assert.deepEqual(painted.map((e) => [e.id, e.x, e.y, e.width, e.height]), before.map((e) => [e.id, e.x, e.y, e.width, e.height]));
  assert.equal(styleFromScene(painted)!.palette, "contraste");
  assert.doesNotMatch(codeFromScene(painted)!, /contraste|palette|paleta/i);
  // O mesmo pedido de novo não muda nada.
  assert.equal(restyleScene(painted, { style: { palette: "contraste" } }).patches.size, 0);
});

test("o Alto contraste vale só no desenho que o escolheu: a paleta do time volta depois", async () => {
  const before = await scene(SOURCE);
  const painted = apply(before, { style: { palette: "contraste" } });
  assert.notDeepEqual(look(painted), look(before));
  const back = apply(painted, { style: { palette: undefined } });
  assert.deepEqual(look(back), look(before));
  assert.equal(styleFromScene(back)!.palette, undefined);
  // E a paleta global não ficou presa na do Alto contraste.
  assert.equal(ROLE_COLORS.servico.stroke, "#1f6cb0");
});

test("desenho salvo antes abre igual: sem paleta ou com a do Padrão do Draw, repintar não muda nada", async () => {
  const saved = await scene(SOURCE);
  assert.equal(styleFromScene(saved)!.palette, undefined);
  for (const style of [{}, { color: "pastel" }, { finish: "clean" }, { connector: "elbow" }, { text: "s" }, { font: "inter" }] as const) {
    // Só o documento do desenho pode ganhar a chave escrita; nada do que se vê muda.
    assert.deepEqual(look(apply(saved, { style })), look(saved), JSON.stringify(style));
    assert.deepEqual(anchors(apply(saved, { style })), anchors(saved), JSON.stringify(style));
  }
  // O desenho feito com a paleta "oute" continua com ela, e o nome desconhecido (de uma versão futura) vale o do time.
  const oute = apply(saved, { style: { palette: "oute" } });
  assert.equal(styleFromScene(oute)!.palette, "oute");
  const future = oute.map((e) => (e.customData?.dsl && (e.customData.dsl as any).doc ? { ...e, customData: { ...e.customData, dsl: { ...(e.customData.dsl as object), doc: { ...(e.customData.dsl as any).doc, style: { ...(e.customData.dsl as any).doc.style, palette: "futura" } } } } } : e)) as El[];
  assert.equal(styleFromScene(future)!.palette, undefined);
  assert.deepEqual(look(apply(future, { style: { color: "pastel" } })), look(saved));
});

test("a seta feita à mão e o traço do conector voltam ao que eram ao sair do Alto contraste", async () => {
  const before = await scene(SOURCE);
  const arrows = before.filter((e) => e.type === "arrow" && kind(e) === "edge");
  assert.ok(arrows.length > 0);
  const painted = apply(before, { style: { palette: "contraste" } });
  for (const a of arrows) {
    const now = painted.find((e) => e.id === a.id)!;
    assert.equal(now.strokeWidth, 1.5);
    assert.ok(now.strokeColor === INK || ROLES.some((r) => now.strokeColor === CONTRAST_COLORS[r].stroke), now.strokeColor);
  }
  const back = apply(painted, { style: { palette: undefined } });
  for (const a of arrows) assert.deepEqual([back.find((e) => e.id === a.id)!.strokeColor, back.find((e) => e.id === a.id)!.strokeWidth], [a.strokeColor, a.strokeWidth]);
  assert.equal(CONNECTOR.length, 9);
});

test("o estilo pronto Alto contraste traz as cinco chaves e a paleta; os outros não pedem paleta", () => {
  const preset = STYLE_PRESETS.find((p) => p.id === "alto-contraste")!;
  assert.equal(preset.palette, "contraste");
  assert.deepEqual(Object.keys(preset.style).sort(), ["color", "connector", "finish", "font", "text"]);
  assert.deepEqual(STYLE_PRESETS.filter((p) => p.id !== "alto-contraste").map((p) => p.palette), [undefined, undefined, undefined, undefined, undefined]);
});

test("um nó feito à mão com papel ganha a trama do Alto contraste e a perde ao sair", async () => {
  const hand = { id: "hand", type: "rectangle", x: 0, y: 0, width: 80, height: 40, strokeColor: "#1e1e1e", backgroundColor: "transparent", strokeWidth: 1, strokeStyle: "solid", fillStyle: "solid", customData: { role: "seguranca" } } as El;
  const base = [...(await scene(SOURCE)), hand];
  const painted = apply(base, { style: { palette: "contraste" } });
  const h = painted.find((e) => e.id === "hand")!;
  assert.deepEqual([h.strokeStyle, h.fillStyle, h.strokeWidth, h.strokeColor], ["solid", "hachure", 2, CONTRAST_COLORS.seguranca.stroke]);
  const back = apply(painted, { style: { palette: undefined } });
  const b = back.find((e) => e.id === "hand")!;
  assert.deepEqual([b.strokeStyle, b.fillStyle, b.strokeWidth], ["solid", "solid", 1]);
});

// ---------------------------------------------------------------- traço e trama feitos à mão

const STROKES = ["solid", "dashed", "dotted"] as const;
const FILLS = ["solid", "hachure", "cross-hatch"] as const;
const COLORS = ["pastel", "strong", "outline"] as const;
const roleOf = (e: El) => (e.customData?.role ?? (e.customData?.dsl as any)?.eff) as (typeof ROLES)[number];
/** Uma forma feita à mão por papel, em negrito (o traço de 2 px que o editor oferece). */
const handShapes = () => ROLES.map((role) => ({ id: `hand-${role}`, type: "rectangle", x: 0, y: 0, width: 80, height: 40, strokeColor: "#1e1e1e", backgroundColor: "transparent", strokeWidth: 2, strokeStyle: "solid", fillStyle: "solid", customData: { role } }) as El);
const painted = (e: El) => kind(e) === "node" || kind(e) === "group" || e.id.startsWith("hand-");

test("repintar a Cor ou trocar o papel mantém o traço e a trama feitos à mão", async () => {
  const saved = [...(await scene(SOURCE)), ...handShapes()];
  assert.ok(saved.some((e) => kind(e) === "node") && saved.some((e) => kind(e) === "group"));
  const nodes = saved.filter((e) => kind(e) === "node").map((e) => e.id);
  const changes: StyleChange[] = [
    ...COLORS.map((color) => ({ style: { color } })),
    ...COLORS.map((color) => ({ style: { color, palette: "oute" as const } })),
    ...ROLES.map((role) => ({ role: { ids: [...nodes, ...ROLES.map((r) => `hand-${r}`)], role } })),
  ];
  for (const stroke of STROKES)
    for (const fill of FILLS) {
      const hand = saved.map((e) => (painted(e) ? { ...e, strokeStyle: stroke, fillStyle: fill } : e)) as El[];
      for (const change of changes)
        for (const e of apply(hand, change).filter(painted)) {
          const at = `${e.id}, ${stroke}/${fill}, ${JSON.stringify(change.style ?? change.role?.role)}`;
          assert.equal(e.fillStyle, fill, at);
          if (e.id.startsWith("hand-")) assert.equal(e.strokeWidth, 2, at);
          // No grupo o traço é parte da Cor (no contorno ele é tracejado), como antes do Alto contraste.
          if (kind(e) !== "group") assert.equal(e.strokeStyle, stroke, at);
          else if (change.style) assert.equal(e.strokeStyle, change.style.color === "outline" ? "dashed" : "solid", at);
        }
    }
});

test("ao sair do Alto contraste volta só o que ele deu: o traço ou a trama trocados à mão ficam", async () => {
  const high = apply([...(await scene(SOURCE)), ...handShapes()], { style: { palette: "contraste" } });
  const marked = high.filter((e) => kind(e) === "node" || e.id.startsWith("hand-"));
  assert.equal(new Set(marked.map(roleOf)).size, ROLES.length, "há um elemento de cada papel");
  for (const stroke of STROKES)
    for (const fill of FILLS)
      // Com a cor do Alto contraste ou já repintada à mão: a trama que ele deu sai do mesmo jeito.
      for (const color of [undefined, "#ff0000"]) {
        const touched = high.map((e) => (marked.includes(e) ? { ...e, strokeStyle: stroke, fillStyle: fill, ...(color ? { strokeColor: color } : {}) } : e)) as El[];
        const out = new Map(apply(touched, { style: { palette: undefined } }).map((e) => [e.id, e]));
        for (const e of marked) {
          const gave = CONTRAST_PATTERNS[roleOf(e)];
          const now = out.get(e.id)!;
          assert.deepEqual(
            [now.strokeStyle, now.fillStyle],
            [stroke === gave.strokeStyle ? "solid" : stroke, fill === gave.fillStyle ? "solid" : fill],
            `${e.id}, ${stroke}/${fill}, ${color}`,
          );
        }
      }
});

test("sem a paleta no desenho, a forma que ficou com a cara do Alto contraste a perde no repintar de Cor", async () => {
  // O "Aplicar" que diz outra cor tira a paleta, e não repinta o que foi feito à mão.
  const plain = await scene(SOURCE);
  const left = apply([...plain, ...handShapes()], { style: { palette: "contraste" } }).filter((e) => e.id.startsWith("hand-"));
  for (const color of COLORS)
    for (const e of apply([...plain, ...left], { style: { color } }).filter((e) => e.id.startsWith("hand-")))
      assert.deepEqual([e.strokeStyle, e.fillStyle, e.strokeWidth], ["solid", "solid", 1], `${e.id}, ${color}`);
});

test("na vista isométrica o tracejado é do externo: entra e sai com o papel, e a trama feita à mão fica", async () => {
  const saved = await scene(`estilo vista: isométrica\n${SOURCE}`);
  const nodes = saved.filter((e) => kind(e) === "node");
  assert.ok(nodes.length > 0);
  const hand = saved.map((e) => (kind(e) === "node" ? { ...e, fillStyle: "hachure" } : e)) as El[];
  const ids = nodes.map((e) => e.id);
  const outside = apply(hand, { role: { ids, role: "externo" } });
  for (const e of outside.filter((e) => ids.includes(e.id))) assert.deepEqual([e.strokeStyle, e.fillStyle], ["dashed", "hachure"], e.id);
  for (const e of apply(outside, { role: { ids, role: "servico" } }).filter((e) => ids.includes(e.id))) assert.deepEqual([e.strokeStyle, e.fillStyle], ["solid", "hachure"], e.id);
});

test("trocar o papel no repintar de Cor tira a trama que o Alto contraste deu pelo papel de antes", async () => {
  // Sem a paleta no desenho (o "Aplicar" a tirou), a forma ainda tem a cara do Alto contraste, e ganha outro papel.
  const plain = await scene(SOURCE);
  const left = apply([...plain, ...handShapes()], { style: { palette: "contraste" } }).filter((e) => e.id.startsWith("hand-"));
  for (const role of ROLES)
    for (const e of apply([...plain, ...left], { role: { ids: left.map((e) => e.id), role } }).filter((e) => e.id.startsWith("hand-")))
      assert.deepEqual([e.strokeStyle, e.fillStyle, e.strokeWidth], ["solid", "solid", 1], `${e.id} vira ${role}`);
});

test("na vista isométrica, trocar o papel repinta as laterais junto, com e sem o Alto contraste", async () => {
  const saved = await scene(`estilo vista: isométrica\n${SOURCE}`);
  const face = (e: El) => [e.strokeColor, e.strokeWidth, e.fillStyle];
  for (const palette of [undefined, "contraste"] as const) {
    const from = palette ? apply(saved, { style: { palette } }) : saved;
    for (const node of from.filter((e) => kind(e) === "node")) {
      const id = (node.customData!.dsl as { id: string }).id;
      for (const role of ROLES) {
        const out = apply(from, { role: { ids: [node.id], role } });
        const top = out.find((e) => e.id === node.id)!;
        const sides = out.filter((e) => kind(e) === "nside" && (e.customData!.dsl as { id: string }).id === id);
        assert.ok(sides.length > 0, id);
        for (const side of sides) assert.deepEqual(face(side), face(top), `${side.id} com o papel ${role}, ${palette ?? "sem paleta"}`);
      }
    }
  }
});

test("teto: 5.000 nós no mesmo lugar repintam, entram e saem do Alto contraste em menos de 5 s", async () => {
  const saved = await scene(SOURCE);
  const node = saved.find((e) => kind(e) === "node")!;
  const meta = node.customData!.dsl as Record<string, unknown>;
  const many = Array.from({ length: 5000 }, (_, i) => ({ ...node, id: `n-${i}`, customData: { role: ROLES[i % ROLES.length], dsl: { ...meta, id: `n${i}`, doc: undefined } } })) as El[];
  let elements = [...saved, ...many];
  const start = performance.now();
  for (const style of [{ color: "strong" }, { palette: "contraste" }, { palette: undefined }] as const) elements = apply(elements, { style });
  assert.ok(performance.now() - start < 5000, `${((performance.now() - start) / 1000).toFixed(2)} s`);
});

// Estilo "Alto contraste" (#425): paleta embutida própria. Texto com 7:1 e traço com 4,5:1 nos dois temas,
// papel distinguível sem cor (traço e trama), nada se move, o código não leva a paleta, e o desenho
// salvo antes (sem paleta, ou com a do "Padrão do Draw") abre igual.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { darkColor } from "../engine/dark.ts";
import { applyCode } from "../agent/apply.ts";
import { toSceneElement } from "../engine/draw.ts";
import { safeElements } from "../engine/safe.ts";
import { CONNECTOR, CONTRAST_COLORS, CONTRAST_PATTERNS, CONTRAST_WIDTH, INK, PAPER, ROLE_COLORS } from "./colors.ts";
import { compileDiagram } from "./compile.ts";
import type { SceneElement } from "./decompile.ts";
import { keepNotes } from "./drawParsed.ts";
import { drawKeepingHand } from "./keepHand.ts";
import { OUTE_STYLE, inTeamStyle } from "./team.ts";
import { cloudPack, registerClouds } from "./packs.ts";
import * as dsl from "./index.ts";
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
          // No grupo, o traço contínuo é o que o app já tinha posto: a Cor Contorno o traceja.
          if (kind(e) !== "group" || stroke !== "solid") assert.equal(e.strokeStyle, stroke, at);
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

// ---------------------------------------------------------------- o que é feito à mão, em todo diagrama

const DIAGRAMS: Record<string, string> = {
  plano: SOURCE,
  isométrico: `estilo vista: isométrica\n${SOURCE}`,
  sequência: `sequencia\napi "API" [papel: servico]\ndb "Banco" [papel: dados]\napi > db : grava\ndb --> api : ok`,
  raia: `raia\ngrupo "Pessoa" papel: pessoa {\n  a "Pede" [papel: pessoa]\n}\ngrupo "Time" {\n  b "Faz" [papel: servico]\n  c "Entrega" [papel: destaque]\n}\na > b\nb > c`,
  tabela: `tabela\ncliente "Cliente" [papel: dados] { id: uuid chave; nome: texto }\npedido "Pedido" [papel: servico] {\n  id: uuid chave\n  cliente: uuid ref\n}\ncliente 1 > * pedido : faz`,
  grade: `grade\ncolunas: "Hoje", "Depois"\nlinhas: "Time", "Produto"\na "Um" [linha: "Time", coluna: "Hoje", papel: servico, icone: ideia]\nb "Dois" [linha: "Produto", coluna: "Depois", papel: dados]`,
};
const diagram = async (name: string) => {
  assert.deepEqual(parseCode(DIAGRAMS[name]).errors, [], name);
  return scene(DIAGRAMS[name]);
};
/** O que leva traço e trama: quadrados e laterais, grupos, o quadro da grade e as formas feitas à mão. */
const textured = (e: El) => ["node", "nside", "group", "board", "brule"].includes(kind(e) ?? "") || e.id.startsWith("hand-");
const roleChanges = (elements: El[]): StyleChange[] => {
  const ids = elements.filter((e) => kind(e) === "node" || kind(e) === "group" || e.id.startsWith("hand-")).map((e) => e.id);
  return ROLES.map((role) => ({ role: { ids, role } }));
};
const everyChange = (elements: El[]): StyleChange[] => [
  ...COLORS.map((color) => ({ style: { color } })),
  // Um estilo pronto sem paleta tira a do Alto contraste, como no painel.
  ...STYLE_PRESETS.map((p) => ({ style: { ...p.style, palette: p.palette } })),
  { style: { palette: "oute" as const } },
  { style: { palette: undefined } },
  ...roleChanges(elements),
];

test("o traço e a trama postos à mão ficam: em todo diagrama, peça e repintura; só muda o que o repintar tinha posto", async () => {
  const lost: string[] = [];
  let checks = 0;
  for (const name of Object.keys(DIAGRAMS)) {
    const saved = [...(await diagram(name)), ...handShapes()];
    const states = { pintado: saved, contorno: apply(saved, { style: { color: "outline" } }), "alto contraste": apply(saved, { style: { palette: "contraste" } }) };
    for (const [state, base] of Object.entries(states)) {
      const changes = everyChange(base);
      // O gabarito: a mesma operação no desenho em que ninguém mexeu.
      const untouched = changes.map((change) => new Map(apply(base, change).map((e) => [e.id, e])));
      for (const stroke of STROKES)
        for (const fill of FILLS) {
          const hand = { strokeStyle: stroke, fillStyle: fill };
          const edited = base.map((e) => (textured(e) ? { ...e, ...hand } : e)) as El[];
          changes.forEach((change, i) => {
            const out = new Map(apply(edited, change).map((e) => [e.id, e]));
            for (const e of base.filter(textured))
              for (const key of ["strokeStyle", "fillStyle"] as const) {
                checks++;
                const want = (e[key] ?? "solid") !== hand[key] ? hand[key] : (untouched[i].get(e.id)![key] ?? "solid");
                const got = out.get(e.id)![key] ?? "solid";
                if (got !== want) lost.push(`${name}, ${state}, ${e.id} ${key} ${hand[key]} virou ${got} (${JSON.stringify(change.style ?? change.role?.role)})`);
              }
          });
        }
    }
  }
  assert.ok(checks > 50_000, `${checks}`);
  assert.equal(lost.length, 0, `${lost.length} de ${checks}:\n${lost.slice(0, 12).join("\n")}`);
});

test("depois do Aplicar, que tira a paleta, o que o Alto contraste pintou na forma da mão continua sendo dele", async () => {
  const plain = await scene(SOURCE);
  const hand = (e: El) => e.id.startsWith("hand-");
  const on: StyleChange = { style: { palette: "contraste" } };
  const off: StyleChange = { style: { palette: undefined } };
  // Aplicar o código: os elementos dele saem do layout, sem a paleta, e os feitos à mão ficam como estavam.
  const applied = [...plain, ...apply([...plain, ...handShapes()], on).filter(hand)] as El[];
  const between: StyleChange[][] = [[], [on], [{ style: { font: "mono" } }], ...COLORS.map((color) => [{ style: { color } }])];
  for (const steps of between) {
    const out = [on, ...steps, off].reduce(apply, applied);
    for (const e of out.filter(hand)) assert.deepEqual([e.strokeStyle, e.fillStyle, e.strokeWidth], ["solid", "solid", 1], `${e.id}, ${JSON.stringify(steps)}`);
  }
});

test("com o time nas cores do Alto contraste, o repintar não toma a forma da mão por uma que o Alto contraste pintou", async () => {
  const plain = await scene(SOURCE);
  inTeamStyle({ ...OUTE_STYLE, palette: CONTRAST_PALETTE }, () => {
    // Pintada pelo time, a forma fica com as cores do Alto contraste; o traço, a trama e a espessura são da mão.
    const saved = apply([...plain, ...handShapes()], { style: { color: "pastel" } }).map((e) =>
      e.id.startsWith("hand-") ? { ...e, ...CONTRAST_PATTERNS[roleOf(e)], strokeWidth: 3 } : e,
    ) as El[];
    for (const change of [...COLORS.map((color) => ({ style: { color } })), ...roleChanges(saved)])
      for (const e of apply(saved, change).filter((e) => e.id.startsWith("hand-"))) {
        const was = saved.find((s) => s.id === e.id)!;
        assert.deepEqual([e.strokeStyle, e.fillStyle, e.strokeWidth], [was.strokeStyle, was.fillStyle, was.strokeWidth], `${e.id}, ${JSON.stringify(change)}`);
      }
  });
});

// ---------------------------------------------------------------- texto claro só sobre fundo cheio

/** As formas feitas à mão, com um texto preso em cada uma, e um nó com legenda. */
const handLabels = () => ROLES.map((role) => ({ id: `text-${role}`, type: "text", containerId: `hand-${role}`, text: "à mão", x: 0, y: 0, width: 40, height: 20, strokeColor: "#1e1e1e" }) as unknown as El);
const WITH_CAPTION: Record<string, string> = {
  ...DIAGRAMS,
  legenda: `a "Um" [papel: servico, legenda: "dentro", icone: servidor]\nb "Dois" [papel: dados, legenda: "embaixo"]\na > b`,
  "legenda isométrica": `estilo vista: isométrica\na "Um" [papel: servico, legenda: "de lado", icone: servidor]\nb "Dois" [legenda: "sem ícone"]\na > b`,
};
/** Quem leva a trama embaixo de cada parte: o contêiner do texto preso, ou o quadrado do nó. */
const under = (elements: El[]) => {
  const byId = new Map(elements.map((e) => [e.id, e]));
  const tiles = new Map(elements.filter((e) => kind(e) === "node").map((e) => [(e.customData!.dsl as { id: string }).id, e]));
  const PARTS = ["nlabel", "ncaption", "nfield", "nkey", "nrule", "cell", "icon"];
  return (e: El) => (typeof e.containerId === "string" ? byId.get(e.containerId) : PARTS.includes(kind(e) ?? "") ? tiles.get((e.customData!.dsl as { id: string }).id) : undefined);
};
const LIGHT = PAPER.slice(1).toLowerCase();

test("o repintar não deixa texto, traço de tabela, chave nem ícone claros sobre trama", async () => {
  const bad: string[] = [];
  let textured = 0;
  let lightOnSolid = 0;
  for (const name of Object.keys(WITH_CAPTION)) {
    assert.deepEqual(parseCode(WITH_CAPTION[name]).errors, [], name);
    const saved = [...(await scene(WITH_CAPTION[name])), ...handShapes(), ...handLabels()];
    for (const [state, base] of Object.entries({ pintado: saved, forte: apply(saved, { style: { color: "strong" } }) }))
      for (const fill of ["solid", "hachure", "cross-hatch"]) {
        const edited = base.map((e) => (kind(e) === "node" || kind(e) === "nside" || (e.id.startsWith("hand-") && e.type !== "text") ? { ...e, fillStyle: fill } : e)) as El[];
        // O repintar de outra chave também não deixa claro o que já estava claro sobre a trama posta à mão.
        for (const change of [...everyChange(edited), { style: { font: "mono" as const } }, { style: { text: "l" as const } }]) {
          const { patches } = restyleScene(edited, change);
          const out = edited.map((e) => ({ ...e, ...patches.get(e.id) })) as El[];
          const holder = under(out);
          for (const e of out) {
            const tile = holder(e);
            if (!tile) continue;
            const light = kind(e) === "icon" ? String(e.fileId).toLowerCase().includes(LIGHT) : String(e.strokeColor).toLowerCase().startsWith(`#${LIGHT}`);
            if ((tile.fillStyle ?? "solid") === "solid") lightOnSolid += light ? 1 : 0;
            else {
              textured++;
              if (light) bad.push(`${name}, ${state}, ${fill}, ${e.id} (${JSON.stringify(change.style ?? change.role?.role)})`);
            }
          }
        }
      }
  }
  assert.ok(textured > 5_000 && lightOnSolid > 100, `a varredura mede pouco: ${textured} sobre trama, ${lightOnSolid} claros sobre fundo cheio`);
  assert.equal(bad.length, 0, `${bad.length} de ${textured}:\n${bad.slice(0, 12).join("\n")}`);
});

test("tirada a trama, o repintar de Cor devolve o texto claro no quadro Forte", async () => {
  for (const name of Object.keys(DIAGRAMS)) {
    const strong = apply([...(await diagram(name)), ...handShapes(), ...handLabels()], { style: { color: "strong" } });
    const textured = apply(strong.map((e) => (kind(e) === "node" || e.id.startsWith("hand-") ? { ...e, fillStyle: "hachure" } : e)) as El[], { style: { color: "strong" } });
    const back = apply(textured.map((e) => (e.fillStyle === "hachure" ? { ...e, fillStyle: "solid" } : e)) as El[], { style: { color: "strong" } });
    assert.deepEqual(back.map((e) => [e.id, e.strokeColor]), strong.map((e) => [e.id, e.strokeColor]), name);
  }
});

test("o que foi posto à mão atravessa sequências de repintura, mesmo igual ao que o Alto contraste dá ao papel", async () => {
  const on: StyleChange = { style: { palette: "contraste" } };
  const off: StyleChange = { style: { palette: undefined } };
  const preset = (name: string): StyleChange => {
    const p = STYLE_PRESETS.find((p) => p.name === name)!;
    return { style: { ...p.style, palette: p.palette } };
  };
  const lost: string[] = [];
  let checks = 0;
  for (const name of Object.keys(DIAGRAMS)) {
    const saved = [...(await diagram(name)), ...handShapes()];
    const role = (i: number) => roleChanges(saved)[i];
    const sequences: StyleChange[][] = [
      [on, off],
      [on, preset("Padrão"), on, preset("Padrão")],
      ...ROLES.map((_, i) => [on, role(i), role((i + 3) % ROLES.length), off]),
      ...ROLES.map((_, i) => [role(i), { style: { color: "outline" as const } }, on, role((i + 5) % ROLES.length), preset("Apresentação")]),
    ];
    const untouched = sequences.map((sequence) => sequence.reduce<El[][]>((steps, change) => [...steps, apply(steps.at(-1) ?? saved, change)], []));
    for (const stroke of STROKES)
      for (const fill of FILLS) {
        const hand = { strokeStyle: stroke, fillStyle: fill };
        const edited = saved.map((e) => (textured(e) ? { ...e, ...hand } : e)) as El[];
        sequences.forEach((sequence, s) => {
          let now = edited;
          sequence.forEach((change, step) => {
            now = apply(now, change);
            const byId = new Map(now.map((e) => [e.id, e]));
            const plain = new Map(untouched[s][step].map((e) => [e.id, e]));
            for (const e of saved.filter(textured))
              for (const key of ["strokeStyle", "fillStyle"] as const) {
                checks++;
                const want = (e[key] ?? "solid") !== hand[key] ? hand[key] : (plain.get(e.id)![key] ?? "solid");
                const got = byId.get(e.id)![key] ?? "solid";
                if (got !== want) lost.push(`${name}, ${e.id} ${key} ${hand[key]} virou ${got} no passo ${step + 1} de ${JSON.stringify(sequence.map((c) => c.style?.palette ?? c.style?.color ?? c.role?.role ?? "sai"))}`);
              }
          });
        });
      }
  }
  assert.ok(checks > 50_000, `${checks}`);
  assert.equal(lost.length, 0, `${lost.length} de ${checks}:\n${lost.slice(0, 12).join("\n")}`);
});

test("nota do que é da mão escrita por fora do app (hostil) não quebra o repintar nem segura a paleta", async () => {
  const high = apply([...(await scene(SOURCE)), ...handShapes()], { style: { palette: "contraste" } });
  const off: StyleChange = { style: { palette: undefined } };
  const want = look(apply(high, off));
  const each = (value: unknown) => ({ strokeStyle: value, fillStyle: value });
  const hostile = [
    null,
    "x".repeat(100_000),
    7,
    [1, 2],
    JSON.parse('{"__proto__": {"fillStyle": "solid"}, "constructor": {"strokeStyle": "solid"}}'),
    each("texto"),
    each(null),
    { fillStyle: { a: [] }, strokeStyle: 9 },
    Object.fromEntries(Array.from({ length: 50_000 }, (_, i) => [`x${i}`, "hachure"])),
  ];
  const next = (await compileDiagram(parseCode(SOURCE).diagram, SOURCE)).elements;
  for (const byHand of hostile) {
    const edited = high.map((e) => ({ ...e, customData: { ...e.customData, byHand } })) as El[];
    const started = performance.now();
    assert.deepEqual(look(apply(edited, off)), want);
    // O "Aplicar" também lê as notas.
    assert.equal(keepNotes(edited, next).length, next.length);
    assert.ok(performance.now() - started < 5_000);
  }
});

test("Aplicar o código não esquece o que é da mão: pelo painel e pelo agente, sair do Alto contraste o mantém", async () => {
  const diagram = parseCode(SOURCE).diagram;
  /** O que o canvas faz no "Aplicar": sai o diagrama de antes, entra o novo, e o feito à mão fica. */
  const panel = async (elements: El[]) => {
    let now = elements;
    await drawKeepingHand(
      {
        elements: () => now,
        applyDiagram: (model, _files, remove) => {
          const drawn = model.map((e) => toSceneElement(e as Record<string, unknown>)) as unknown as El[];
          const gone = new Set([...remove, ...drawn.map((e) => e.id)]);
          now = [...now.filter((e) => !gone.has(e.id)), ...drawn];
        },
      },
      diagram,
      SOURCE,
    );
    return now;
  };
  const agent = async (elements: El[]) => {
    const done = await applyCode(SOURCE, elements);
    assert.ok(done.ok);
    const fresh = new Map((done.elements as El[]).map((e) => [e.id, e]));
    return [...elements.filter((e) => !fresh.has(e.id)), ...[...fresh.values()].filter((e) => !e.isDeleted)];
  };
  const saved = [...(await scene(SOURCE)), ...handShapes()];
  const off: StyleChange = { style: { palette: undefined } };
  const plain = new Map(apply(apply(saved, { style: { palette: "contraste" } }), off).map((e) => [e.id, e]));
  const lost: string[] = [];
  for (const [path, again] of Object.entries({ panel, agent }))
    for (const stroke of STROKES)
      for (const fill of FILLS) {
        const hand = { strokeStyle: stroke, fillStyle: fill };
        const edited = saved.map((e) => (textured(e) ? { ...e, ...hand } : e)) as El[];
        const out = new Map(apply(await again(apply(edited, { style: { palette: "contraste" } })), off).map((e) => [e.id, e]));
        // Só a forma feita à mão é conferida. No elemento do código, o "Aplicar" mantém a trama que difere da que ele desenha
        // (#578) e não mantém o traço (`FIELDS` de keepHand.ts não o tem), como na `main`.
        for (const e of saved.filter((e) => e.id.startsWith("hand-")))
          for (const key of ["strokeStyle", "fillStyle"] as const) {
            const want = hand[key] !== "solid" ? hand[key] : plain.get(e.id)![key];
            const got = out.get(e.id)![key] ?? "solid";
            if (got !== want) lost.push(`${path}, ${e.id} ${key} ${hand[key]} virou ${got}`);
          }
      }
  assert.equal(lost.length, 0, `${lost.length}:\n${lost.slice(0, 12).join("\n")}`);
});

// ---------------------------------------------------------------- a cópia leva o que é da mão

/** O Ctrl+D do canvas: outro id, o mesmo resto (com `customData`), um pouco ao lado. */
const duplicated = (elements: El[]) => [
  ...elements,
  ...elements.filter(textured).map((e) => ({ ...structuredClone(e), id: `copia-${e.id}`, x: e.x + 10, y: e.y + 10 }) as El),
];
const withCopies = (change: StyleChange): StyleChange =>
  change.role ? { role: { ...change.role, ids: [...change.role.ids, ...change.role.ids.map((id) => `copia-${id}`)] } } : change;

test("a peça duplicada leva o traço e a trama da mão: em todo diagrama e peça, duplicada em qualquer ponto da sequência", async () => {
  const on: StyleChange = { style: { palette: "contraste" } };
  const off: StyleChange = { style: { palette: undefined } };
  const preset = (name: string): StyleChange => {
    const p = STYLE_PRESETS.find((p) => p.name === name)!;
    return { style: { ...p.style, palette: p.palette } };
  };
  const lost: string[] = [];
  let checks = 0;
  for (const name of Object.keys(DIAGRAMS)) {
    const saved = [...(await diagram(name)), ...handShapes()];
    const role = (i: number) => roleChanges(saved)[i];
    const sequences: StyleChange[][] = [
      [on, preset("Padrão")],
      [on, off],
      [on, role(4), { style: { color: "strong" } }, off],
      [{ style: { color: "outline" } }, on, preset("Apresentação")],
    ];
    for (const stroke of STROKES)
      for (const fill of FILLS) {
        const edited = saved.map((e) => (textured(e) ? { ...e, strokeStyle: stroke, fillStyle: fill } : e)) as El[];
        for (const sequence of sequences)
          for (let at = 0; at < sequence.length; at++) {
            let now = edited;
            sequence.forEach((change, step) => {
              if (step === at) now = duplicated(now);
              now = apply(now, step >= at ? withCopies(change) : change);
              if (step < at) return;
              const byId = new Map(now.map((e) => [e.id, e]));
              for (const e of saved.filter(textured))
                for (const key of ["strokeStyle", "fillStyle"] as const) {
                  checks++;
                  const [copy, original] = [byId.get(`copia-${e.id}`)![key] ?? "solid", byId.get(e.id)![key] ?? "solid"];
                  if (copy !== original) lost.push(`${name}, ${e.id} ${key} ${stroke}/${fill}: cópia ${copy}, original ${original}, passo ${step + 1}, duplicada antes do ${at + 1}`);
                }
            });
          }
      }
  }
  assert.ok(checks > 30_000, `${checks}`);
  assert.equal(lost.length, 0, `${lost.length} de ${checks}:\n${lost.slice(0, 12).join("\n")}`);
});

// ---------------------------------------------------------------- a nota atravessa os filtros

/** Salvar e reabrir, ou copiar e colar: o que passa pelo filtro do navegador (o do servidor tem a mesma lista). */
const filtered = (elements: El[]) => safeElements(structuredClone(elements)) as El[];

test("o que é da mão não se perde ao salvar e reabrir nem ao colar: em todo diagrama e peça, em qualquer ponto da sequência", async () => {
  const on: StyleChange = { style: { palette: "contraste" } };
  const off: StyleChange = { style: { palette: undefined } };
  const lost: string[] = [];
  let checks = 0;
  for (const name of Object.keys(DIAGRAMS)) {
    const saved = [...(await diagram(name)), ...handShapes()];
    const role = (i: number) => roleChanges(saved)[i];
    const sequences: StyleChange[][] = [[on, off], [on, role(4), { style: { color: "strong" } }, off]];
    for (const stroke of STROKES)
      for (const fill of FILLS) {
        const edited = saved.map((e) => (textured(e) ? { ...e, strokeStyle: stroke, fillStyle: fill } : e)) as El[];
        for (const sequence of sequences)
          for (let at = 0; at < sequence.length; at++) {
            // `free` nunca passa por filtro; `through` é salvo e reaberto a cada passo, e colado antes do passo `at`.
            let free = edited;
            let through = edited;
            sequence.forEach((change, step) => {
              if (step === at) {
                free = duplicated(free);
                through = [...through, ...filtered(duplicated(through).slice(through.length))];
              }
              const asked = step >= at ? withCopies(change) : change;
              free = apply(free, asked);
              through = filtered(apply(through, asked));
              if (step < at) return;
              const want = new Map(free.map((e) => [e.id, e]));
              for (const e of through.filter((e) => textured(want.get(e.id)!)))
                for (const key of ["strokeStyle", "fillStyle"] as const) {
                  checks++;
                  const [got, expected] = [e[key] ?? "solid", want.get(e.id)![key] ?? "solid"];
                  if (got !== expected) lost.push(`${name}, ${e.id} ${key} ${stroke}/${fill}: ${got} em vez de ${expected}, passo ${step + 1}, colada antes do ${at + 1}`);
                }
            });
          }
      }
  }
  assert.ok(checks > 15_000, `${checks}`);
  assert.equal(lost.length, 0, `${lost.length} de ${checks}:\n${lost.slice(0, 12).join("\n")}`);
});

test("o filtro do navegador só deixa passar em byHand traço e trama da lista", () => {
  // Sem o `structuredClone` de `filtered`: a entrada funda o estoura antes de chegar ao filtro.
  const of = (byHand: unknown) => (safeElements([{ id: "a", type: "rectangle", customData: { role: "dados", byHand } }]) as unknown as El[])[0].customData;
  assert.deepEqual(of({ strokeStyle: "dashed", fillStyle: "cross-hatch" }), { role: "dados", byHand: { strokeStyle: "dashed", fillStyle: "cross-hatch" } });
  for (const fill of ["hachure", "cross-hatch", "solid", "zigzag"]) assert.deepEqual(of({ fillStyle: fill }), { role: "dados", byHand: { fillStyle: fill } });
  assert.deepEqual(of({ strokeStyle: "dotted", fillStyle: "<script>", html: "x", toString: 1 }), { role: "dados", byHand: { strokeStyle: "dotted" } });
  const deep = JSON.parse(`${'{"fillStyle":'.repeat(5_000)}1${"}".repeat(5_000)}`);
  for (const bad of ["solid", 7, true, null, [], ["dashed"], {}, { fillStyle: ["solid"] }, { strokeStyle: { toString: "dashed" } }, { fillStyle: "x".repeat(1_000_000) }, deep, JSON.parse('{"__proto__":{"fillStyle":"solid"}}')])
    assert.deepEqual(of(bad), { role: "dados" }, JSON.stringify(bad)?.slice(0, 80));
});

// ---------------------------------------------------------------- o Preenchimento trocado à mão

type Follow = {
  watchFill?: () => (elements: readonly El[]) => ReadonlySet<string>;
  inkOnFill?: (elements: readonly El[], changed: ReadonlySet<string>) => { patches: ReadonlyMap<string, object>; files: { id: string; dataURL: string }[] };
};
const { watchFill, inkOnFill } = dsl as unknown as Follow;

/** O canvas: o painel "Estilo do diagrama" repinta; o Preenchimento de "Propriedades" só muda a trama, e a tinta segue atrás. */
const canvas = (start: El[]) => {
  let now = start;
  const watch = watchFill?.();
  const follow = () => {
    const changed = watch?.(now);
    if (!changed) return;
    const { patches } = inkOnFill!(now, changed);
    now = now.map((e) => ({ ...e, ...patches.get(e.id) })) as El[];
  };
  follow();
  return {
    get: () => now,
    paint(change: StyleChange) {
      const { patches } = restyleScene(now, change);
      now = now.map((e) => ({ ...e, ...patches.get(e.id) })) as El[];
      follow();
    },
    fill(pick: (e: El) => boolean, fillStyle: string) {
      now = now.map((e) => (pick(e) ? { ...e, fillStyle } : e)) as El[];
      follow();
    },
  };
};
const filled = (e: El) => kind(e) === "node" || kind(e) === "nside" || (e.id.startsWith("hand-") || e.id.startsWith("copia-hand-")) && e.type !== "text";
/** Cópias longe dos originais, com id e grupos novos, como o canvas faz. */
const copiesFar = (elements: El[]) =>
  elements
    .filter((e) => kind(e) !== "group" && !["gpill", "gname", "edge", "epill", "elabel", "board", "brule", "bname"].includes(kind(e) ?? ""))
    .map((e) => ({ ...structuredClone(e), id: `copia-${e.id}`, x: e.x + 5000, groupIds: ((e.groupIds as string[] | undefined) ?? []).map((g) => `copia-${g}`), ...(e.containerId ? { containerId: `copia-${e.containerId}` } : {}) }) as El);
test("trocar o Preenchimento à mão acerta a tinta de dentro: nas duas ordens, em todo diagrama, parte e cópia", async () => {
  type Step = { paint: StyleChange } | { fill: string; only?: "copias" };
  const strong: Step = { paint: { style: { color: "strong" } } };
  const outline: Step = { paint: { style: { color: "outline" } } };
  const to = (fill: string, only?: "copias"): Step => ({ fill, only });
  const contrastOn: Step = { paint: { style: { palette: "contraste" } } };
  const sequences: Step[][] = [
    [strong, to("cross-hatch"), to("solid")],
    [to("hachure"), strong, to("solid")],
    [strong, to("hachure"), to("cross-hatch"), to("solid")],
    [outline, to("cross-hatch"), strong, to("solid")],
    [strong, to("hachure"), outline, strong, to("solid")],
    [strong, to("hachure", "copias"), to("solid", "copias")],
    [to("cross-hatch", "copias"), strong, to("solid", "copias")],
    // Com o Alto contraste, que põe a própria trama: tirada à mão, o claro volta.
    [strong, contrastOn, to("solid")],
    [contrastOn, strong, to("cross-hatch"), to("solid")],
  ];
  const bad: string[] = [];
  let hatchedParts = 0;
  let restored = 0;
  for (const name of Object.keys(WITH_CAPTION)) {
    const own = [...(await scene(WITH_CAPTION[name])), ...handShapes(), ...handLabels()];
    const start = [...own, ...copiesFar(own)];
    for (const [s, sequence] of sequences.entries()) {
      const page = canvas(start);
      // O gabarito: a mesma sequência de repinturas, sem nunca tocar na trama.
      const plain = canvas(start);
      for (const [step, op] of sequence.entries()) {
        if ("paint" in op) {
          page.paint(op.paint);
          plain.paint(op.paint);
        } else page.fill((e) => filled(e) && (!op.only || e.id.startsWith("copia-")), op.fill);
        const out = page.get();
        const holder = holderOf(out);
        const wanted = new Map(plain.get().map((e) => [e.id, e]));
        for (const e of out) {
          const tile = holder(e);
          if (!tile) continue;
          const at = `${name}, sequência ${s + 1}, passo ${step + 1}, ${e.id}`;
          const light = kind(e) === "icon" ? String(e.fileId).toLowerCase().includes(LIGHT) : String(e.strokeColor).toLowerCase().startsWith(`#${LIGHT}`);
          if ((tile.fillStyle ?? "solid") !== "solid") {
            hatchedParts++;
            if (light) bad.push(`${at}: claro sobre trama`);
          } else {
            restored++;
            const want = wanted.get(e.id)!;
            // Com o Alto contraste o gabarito segue com a trama da paleta, e não serve: vale o claro sobre o quadro cheio e escuro.
            if (sequence.includes(contrastOn)) {
              if (!light && tile.strokeColor === tile.backgroundColor && kind(e) !== "nrule") bad.push(`${at}: escuro no fundo cheio`);
            } else if (e.strokeColor !== want.strokeColor || e.fileId !== want.fileId) bad.push(`${at}: ${e.strokeColor} no fundo cheio, o certo é ${want.strokeColor}`);
          }
        }
      }
    }
    // O repintar e a trama concordam: depois de qualquer repintura não há tinta a acertar.
    const forte = apply(start, { style: { color: "strong" } });
    for (const change of everyChange(forte)) {
      const out = apply(forte, change);
      const { patches } = inkOnFill?.(out, new Set(out.map((e) => e.id))) ?? { patches: new Map() };
      if (patches.size) bad.push(`${name}, ${JSON.stringify(change.style ?? change.role?.role)}: ${[...patches.keys()].slice(0, 3)} mudariam`);
    }
  }
  assert.ok(hatchedParts > 2_000 && restored > 2_000, `a varredura mede pouco: ${hatchedParts} sobre trama, ${restored} sobre fundo cheio`);
  assert.equal(bad.length, 0, `${bad.length}:\n${bad.slice(0, 12).join("\n")}`);
});

// ---------------------------------------------------------------- a regra inteira da tinta (#425)
// Depois que a pessoa troca a trama de uma forma, a tinta do app sobre ela (texto, campo, chave, legenda e ícone) é escura
// na hachura e no cruzado, e clara no fundo cheio e escuro, como a letra que ficou da cor do fundo. Outra cor fica como está.
// Varia: o diagrama, a peça e a cópia; o que foi escolhido (tudo, só o quadrado, só as laterais); a ordem e a repetição de
// repintar, trocar a trama, a cor da borda (nas formas ou na seleção inteira), o fundo, colar estilo, girar e reabrir.

/** A geometria do teste, própria dele: os limites de um elemento (pelos pontos, quando há) e o giro. */
const bounds = (e: El) => {
  const points = (e.points ?? [[0, 0], [e.width, e.height]]) as [number, number][];
  const [xs, ys] = [points.map((p) => p[0]), points.map((p) => p[1])];
  return { left: e.x + Math.min(...xs), right: e.x + Math.max(...xs), top: e.y + Math.min(...ys), bottom: e.y + Math.max(...ys) };
};
const centre = (e: El) => {
  const b = bounds(e);
  return [(b.left + b.right) / 2, (b.top + b.bottom) / 2] as [number, number];
};
const turned = ([x, y]: [number, number], [cx, cy]: [number, number], by: number): [number, number] => [
  cx + (x - cx) * Math.cos(by) - (y - cy) * Math.sin(by),
  cy + (x - cx) * Math.sin(by) + (y - cy) * Math.cos(by),
];
const covers = (shape: El, point: [number, number]) => {
  const [x, y] = turned(point, centre(shape), -((shape.angle as number) ?? 0));
  if (shape.type !== "line") {
    const [cx, cy] = centre(shape);
    const [u, v] = [Math.abs(x - cx) / (shape.width / 2), Math.abs(y - cy) / (shape.height / 2)];
    return shape.type === "diamond" ? u + v <= 1 : shape.type === "ellipse" ? u * u + v * v <= 1 : u <= 1 && v <= 1;
  }
  const corners = (shape.points as [number, number][]).map(([px, py]) => [shape.x + px, shape.y + py]);
  return corners.reduce((inside, [ax, ay], i) => {
    const [bx, by] = corners[(i + corners.length - 1) % corners.length];
    return ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax ? !inside : inside;
  }, false);
};
const INNER = ["nlabel", "ncaption", "nfield", "nkey", "nrule", "cell", "icon"];
/** A forma atrás de cada parte: o contêiner do texto preso; senão o quadrado, ou a lateral do bloco, sob o meio dela. */
const holderOf = (elements: El[]) => {
  const byId = new Map(elements.map((e) => [e.id, e]));
  const key = (e: El) => `${(e.customData?.dsl as { id?: string } | undefined)?.id} ${(e.groupIds as string[] | undefined)?.[0]}`;
  const shapes = new Map<string, El[]>();
  // O quadrado é desenhado por cima das laterais: ele vem primeiro.
  for (const part of ["node", "nside"])
    for (const e of elements) if (kind(e) === part) shapes.set(key(e), [...(shapes.get(key(e)) ?? []), e]);
  return (e: El) => {
    if (typeof e.containerId === "string") return byId.get(e.containerId);
    return INNER.includes(kind(e) ?? "") ? shapes.get(key(e))?.find((s) => covers(s, centre(e))) : undefined;
  };
};
/** "clara" e "escura" são as duas tintas do app; o resto é cor escolhida. */
const inkOf = (e: El) => {
  const value = String(kind(e) === "icon" ? e.fileId : e.strokeColor).toLowerCase();
  return value.includes(LIGHT) ? "clara" : value.includes(INK.slice(1).toLowerCase()) ? "escura" : "outra";
};
const shape = (e: El) => ["node", "nside"].includes(kind(e) ?? "") || (e.id.replace("copia-", "").startsWith("hand-") && e.type !== "text");

type Gesture = { name: string; paint?: StyleChange; touch?: (e: El) => Record<string, unknown> | undefined; turn?: boolean; reload?: boolean };
const on = (which: (e: El) => boolean, patch: Record<string, unknown>) => (e: El) => (which(e) ? patch : undefined);
const tileOnly = (e: El) => shape(e) && kind(e) !== "nside";
const GESTURES: Gesture[] = [
  { name: "Forte", paint: { style: { color: "strong" } } },
  { name: "Contorno", paint: { style: { color: "outline" } } },
  { name: "Alto contraste", paint: { style: { palette: "contraste" } } },
  { name: "Fonte", paint: { style: { font: "mono" } } },
  { name: "Cruzado", touch: on(shape, { fillStyle: "cross-hatch" }) },
  { name: "Hachura só no quadrado", touch: on(tileOnly, { fillStyle: "hachure" }) },
  { name: "Hachura só nas laterais", touch: on((e) => kind(e) === "nside", { fillStyle: "hachure" }) },
  { name: "Sólido", touch: on(shape, { fillStyle: "solid" }) },
  { name: "Sólido só no quadrado", touch: on(tileOnly, { fillStyle: "solid" }) },
  { name: "borda vermelha", touch: on(shape, { strokeColor: ROLE_COLORS.seguranca.stroke }) },
  { name: "borda tinta", touch: on(shape, { strokeColor: INK }) },
  { name: "seleção vermelha", touch: on(() => true, { strokeColor: ROLE_COLORS.seguranca.stroke }) },
  { name: "seleção tinta", touch: on(() => true, { strokeColor: INK }) },
  { name: "fundo branco", touch: on(shape, { backgroundColor: "#ffffff" }) },
  // Colar estilo vale para o grupo inteiro do nó, letra solta junto: ela recebe a cor da borda de origem. O texto preso não,
  // porque a origem é um quadro do código, sem texto preso.
  { name: "colar estilo Forte", touch: on((e) => !e.containerId, { strokeColor: ROLE_COLORS.servico.stroke, backgroundColor: ROLE_COLORS.servico.stroke, fillStyle: "solid" }) },
  { name: "girar", turn: true },
  { name: "reabrir", reload: true },
];

const POINTED = [
  ["borda vermelha", "Cruzado", "Sólido"],
  ["Cruzado", "borda vermelha", "Sólido"],
  ["Contorno", "Cruzado", "Forte", "borda vermelha", "Sólido"],
  ["Cruzado", "Sólido"],
  ["Contorno", "Cruzado", "Forte", "Sólido"],
  ["Hachura só nas laterais", "Forte"],
  ["Hachura só nas laterais", "Contorno", "Forte"],
  // Um ícone na cor do papel (Contorno) recebe o estilo colado de um quadro Forte.
  ["Contorno", "Cruzado", "colar estilo Forte"],
  ["Cruzado", "colar estilo Forte"],
];

const sweep = (start: El[], length: number, label: string, bad: string[], seen: { hatched: number; full: number }) => {
  const tail = [GESTURES.find((g) => g.name === "Cruzado")!, GESTURES.find((g) => g.name === "Sólido")!];
  const step = (now: El[], watch: (elements: El[]) => ReadonlySet<string>, gesture: Gesture, path: string) => {
    let next = now;
    if (gesture.paint) next = apply(now, gesture.paint);
    else if (gesture.touch) next = now.map((e) => ({ ...e, ...gesture.touch!(e) })) as El[];
    else if (gesture.turn)
      next = now.map((e) => {
        const middle = centre(e);
        const [x, y] = turned(middle, [0, 0], Math.PI / 2);
        return { ...e, x: e.x + x - middle[0], y: e.y + y - middle[1], angle: ((e.angle as number) ?? 0) + Math.PI / 2 };
      }) as El[];
    let watching = watch;
    if (gesture.reload) {
      watching = watchFill!() as typeof watch;
      watching(next);
    }
    const changed = watching(next);
    const { patches } = inkOnFill!(next, changed);
    const out = patches.size ? (next.map((e) => ({ ...e, ...patches.get(e.id) })) as El[]) : next;
    // Repintar não troca a trama posta à mão, e não pode deixar o claro sobre ela (uma face sozinha hachurada, por exemplo).
    if (!changed.size && !gesture.paint) return { out, watching };
    const holder = holderOf(out);
    for (const [i, e] of out.entries()) {
      if (e.type !== "text" && kind(e) !== "icon" && kind(e) !== "nrule") continue;
      const back = holder(e);
      if (!back || !(changed.has(back.id) || gesture.paint)) continue;
      const hatched = (back.fillStyle ?? "solid") !== "solid";
      const full = !hatched && /^#[0-9a-f]{6}$/i.test(String(back.backgroundColor)) && ratio(PAPER, back.backgroundColor) > ratio(INK, back.backgroundColor);
      const ink = inkOf(e);
      if (!changed.has(back.id) && !hatched) continue;
      if (hatched) seen.hatched++;
      else if (full) seen.full++;
      const was = inkOf(next[i]);
      // A letra da própria cor do fundo some: não é uma cor que a pessoa escolheu para ler.
      const gone = (letter: El) => full && kind(e) !== "icon" && letter.strokeColor === back.backgroundColor;
      // O repintar escolhe a cor de tudo; fora dele, a cor escolhida pela pessoa não muda.
      if (hatched && ink === "clara") bad.push(`${label} [${path}] ${e.id}: clara sobre trama`);
      // O ícone não tem cor que a pessoa escolha: sobre o cheio e escuro, só o claro serve (a peça tem tons próprios).
      else if (full && (ink === "escura" || (kind(e) === "icon" && ink !== "clara" && !String(e.fileId).startsWith("dsl-piece")))) bad.push(`${label} [${path}] ${e.id}: escura sobre fundo cheio`);
      else if (gone(e)) bad.push(`${label} [${path}] ${e.id}: some no fundo da mesma cor`);
      else if (!gesture.paint && kind(e) !== "icon" && was === "outra" && !gone(next[i]) && e.strokeColor !== next[i].strokeColor) bad.push(`${label} [${path}] ${e.id}: trocou a cor escolhida`);
    }
    return { out, watching };
  };
  const walk = (now: El[], watch: (elements: El[]) => ReadonlySet<string>, path: string[]) => {
    const rest = path.length < length ? GESTURES : [];
    // Cada gesto parte de uma cópia do que o vigia já viu.
    for (const gesture of rest) {
      const fork = watchFill!() as typeof watch;
      fork(now);
      const { out, watching } = step(now, fork, gesture, [...path, gesture.name].join(" > "));
      walk(out, watching, [...path, gesture.name]);
    }
    if (rest.length) return;
    let at = now;
    let watching = watch;
    for (const gesture of tail) ({ out: at, watching } = step(at, watching, gesture, [...path, gesture.name].join(" > ")));
  };
  const opened = () => {
    const watch = watchFill!() as (elements: El[]) => ReadonlySet<string>;
    watch(start);
    return watch;
  };
  walk(start, opened(), []);
  // As ordens que as auditorias apontaram, por inteiro e em todo diagrama.
  for (const names of POINTED) {
    let at = start;
    let watching = opened();
    for (const [i, name] of names.entries())
      ({ out: at, watching } = step(at, watching, GESTURES.find((g) => g.name === name)!, names.slice(0, i + 1).join(" > ")));
  }
};

test("a regra inteira da tinta: depois de trocar a trama, em todo diagrama, parte, cópia e ordem de gestos", async () => {
  const bad: string[] = [];
  const seen = { hatched: 0, full: 0 };
  const sources = { ...WITH_CAPTION, peças: `a "Um" [icone: peca-servidor, papel: servico]\nb "Dois" [papel: dados]\na > b` };
  // Três gestos livres onde há lateral, legenda, campo e chave; dois nos outros.
  const DEEP = new Set(["legenda", "legenda isométrica", "tabela"]);
  for (const [name, source] of Object.entries(sources)) {
    const nodes = await scene(source);
    const own = [...nodes, ...handShapes().slice(2, 4), ...handLabels().slice(2, 4)];
    // As formas feitas à mão ficam uma longe da outra e das peças do código.
    const placed = own.map((e) => (e.id.includes("hand-") || e.id.includes("text-") ? { ...e, x: -3000 - ROLES.indexOf(e.id.split("-")[1] as (typeof ROLES)[number]) * 200 } : e)) as El[];
    const start = apply([...placed, ...copiesFar(placed)], { style: { color: "strong" } });
    sweep(start, DEEP.has(name) ? 3 : 2, name, bad, seen);
  }
  assert.ok(seen.hatched > 100_000 && seen.full > 100_000, `a varredura mede pouco: ${seen.hatched} sobre trama, ${seen.full} sobre fundo cheio`);
  const kinds = new Set(bad.map((b) => b.split(": ").pop()));
  assert.equal(bad.length, 0, `${bad.length} de ${seen.hatched + seen.full} (${[...kinds].join(", ")}):\n${[...new Map(bad.map((b) => [b.split(" [")[0] + b.split(": ").pop(), b])).values()].slice(0, 30).join("\n")}`);
});

test("teto: trocar o Preenchimento de 5.000 nós no mesmo lugar acerta a tinta", async () => {
  const base = await scene(SOURCE);
  const parts = base.filter((e) => ["node", "nlabel"].includes(kind(e) ?? "") && (e.customData!.dsl as { id: string }).id === "app");
  const many = Array.from({ length: 5_000 }, (_, i) =>
    parts.map((e) => ({ ...e, id: `${e.id}-${i}`, groupIds: [`g${i}`], fillStyle: kind(e) === "node" ? "hachure" : e.fillStyle })),
  ).flat() as El[];
  const start = performance.now();
  inkOnFill?.(many, new Set(many.map((e) => e.id)));
  assert.ok(performance.now() - start < 5000, `${((performance.now() - start) / 1000).toFixed(2)} s`);
});

// O custo é do tamanho do desenho, e não de partes × faces × pontos. O desenho pode vir de fora, com o que o app não faz.
test("teto: um desenho montado para pesar (faces, partes e pontos no mesmo nó) não trava a tinta nem o repintar", async (t) => {
  const packed = cloudPack();
  t.after(() => registerClouds(packed));
  // Um ícone de nuvem grande (o maior oficial tem 46 mil letras), e muitas partes que o mostram.
  registerClouds({ pesado: ["Pesado", `<svg>${"a".repeat(200_000)}</svg>`] });
  const base = await scene(`estilo vista: isométrica\na "Um" [papel: servico, icone: servidor]\nb "Dois"\na > b`);
  const part = (k: string) => base.find((e) => kind(e) === k && (e.customData!.dsl as { id?: string }).id === "a")!;
  const [tile, face, label] = [part("node"), part("nside"), part("nlabel")];
  const many = (n: number, make: (i: number) => El) => Array.from({ length: n }, (_, i) => make(i));
  const path = (n: number) => Array.from({ length: n }, (_, i) => [i % 100, Math.floor(i / 100) % 40]);
  const faces = (n: number, points = face.points as number[][], extra = {}) => many(n, (i) => ({ ...face, id: `face-${i}`, points, ...extra }) as El);
  // Longe de todas as faces: cada parte é comparada com tudo o que houver.
  const texts = (n: number, extra = {}) => many(n, (i) => ({ ...label, id: `text-${i}`, x: 1e6, strokeColor: PAPER, ...extra }) as El);
  const rule = { ...face, id: "rule", strokeColor: PAPER, customData: { dsl: { k: "nrule", id: "a" } }, points: path(300_000) } as El;
  const loose = { groupIds: [] };
  const [figure, heavy] = [part("icon"), { ...tile, customData: { ...tile.customData, dsl: { ...(tile.customData!.dsl as object), icon: "cloud:pesado" } } } as El];
  const CASES: Record<string, El[]> = {
    "muitas faces": [tile, ...faces(3_000), ...texts(6_000)],
    "faces de muitos pontos": [tile, ...faces(100, path(1_000)), ...texts(5_000)],
    "uma face de 300 mil pontos": [tile, ...faces(1, path(300_000)), ...texts(2_000)],
    "uma parte de 300 mil pontos": [tile, face, rule, ...texts(100)],
    "quadrado em linha de muitos pontos": [{ ...tile, type: "line", points: path(100_000) } as El, ...texts(5_000)],
    "muitas partes com o mesmo ícone pesado": [heavy, ...many(5_000, (i) => ({ ...figure, id: `icon-${i}` }) as El)],
    "faces e partes sem grupo": [{ ...tile, ...loose } as El, ...faces(3_000, undefined, loose), ...texts(6_000, loose)],
    "quadrado num grupo de nome enorme": [{ ...tile, groupIds: ["g".repeat(1_000_000)] } as El, face, ...texts(5_000, loose)],
  };
  const slow: string[] = [];
  for (const [name, elements] of Object.entries(CASES)) {
    const shapes = new Set(elements.filter((e) => ["node", "nside"].includes(kind(e) ?? "")).map((e) => e.id));
    const hatched = elements.map((e) => (shapes.has(e.id) ? ({ ...e, fillStyle: "cross-hatch" } as El) : e));
    const actions = {
      "trocar a trama": () => inkOnFill!(hatched, shapes),
      "repintar só a fonte": () => restyleScene(hatched, { style: { font: "mono" } }),
      "repintar a Cor": () => restyleScene(hatched, { style: { color: "strong" } }),
    };
    for (const [action, run] of Object.entries(actions)) {
      const start = performance.now();
      try {
        run();
      } catch (error) {
        slow.push(`${name}, ${action}: ${(error as Error).message}`);
        continue;
      }
      const seconds = (performance.now() - start) / 1000;
      if (seconds > 2) slow.push(`${name}, ${action}: ${seconds.toFixed(2)} s`);
    }
  }
  assert.deepEqual(slow, []);
});

test("o limite de faces e de pontos não alcança o bloco do app: um texto sobre o corpo do cilindro segue a trama", async () => {
  const start = apply(await scene(`estilo vista: isométrica\na "Um" [papel: dados, legenda: "de lado", icone: banco]\nb "Dois"\na > b`), { style: { color: "strong" } });
  const body = start.find((e) => kind(e) === "nside" && (e.customData!.dsl as { part?: string }).part === "body")!;
  const caption = start.find((e) => kind(e) === "ncaption")!;
  assert.ok((body.points as unknown[]).length >= 20 && caption.strokeColor.startsWith(PAPER), "o cilindro com legenda clara");
  // A legenda desce até a parte do corpo que o topo não cobre.
  const low = { x: body.x + body.width / 2 - caption.width / 2, y: body.y + body.height - caption.height - 6 };
  const hatched = start.map((e) =>
    ["node", "nside"].includes(kind(e) ?? "") ? ({ ...e, fillStyle: "cross-hatch" } as El) : e === caption ? ({ ...e, ...low } as El) : e,
  );
  const { patches } = inkOnFill!(hatched, new Set([body.id]));
  assert.deepEqual(patches.get(caption.id), { strokeColor: INK });
});

test("o quadrado invisível de uma peça segue contínuo e sólido, sem trama da paleta nem nota", async () => {
  const start = await scene(`a "Um" [icone: peca-servidor, papel: mensageria]\nb "Dois" [icone: peca-servidor, papel: seguranca]`);
  let now = start;
  for (const change of [{ style: { palette: "contraste" as const } }, { style: { color: "strong" as const } }, { style: { palette: undefined } }]) {
    now = apply(now, change);
    for (const e of now.filter((e) => kind(e) === "node"))
      assert.deepEqual([e.strokeStyle, e.fillStyle, e.customData?.byHand], ["solid", "solid", undefined], `${e.id} em ${JSON.stringify(change.style)}`);
  }
});

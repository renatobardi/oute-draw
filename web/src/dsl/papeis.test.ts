// Papéis "pessoa" e "ia" (#428): quem faz o passo. Contraste AA nos dois temas, as palavras em PT e EN,
// e a paleta de time salva só com os seis papéis de antes, que continua abrindo.
import assert from "node:assert/strict";
import { test } from "node:test";

import { ROLE_COLORS, EXPORT_LOOK, PAPER } from "./colors.ts";
import { darkColor } from "../engine/dark.ts";
import { compileDiagram } from "./compile.ts";
import { OUTE_STYLE, ROLES, applyTeamStyle, codeFromScene, parseCode, restyleScene, type TeamStyle } from "./index.ts";
import { toSceneElement } from "../engine/draw.ts";
import type { SceneElement } from "./decompile.ts";

const NEW = ["pessoa", "ia"] as const;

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

test("os dois papéis novos estão na lista de papéis", () => {
  for (const role of NEW) assert.ok(ROLES.includes(role), role);
  assert.equal(ROLES.length, 8);
});

test("pessoa e ia: o texto (tom do papel) e o traço passam de 4,5:1 sobre o papel e sobre o suave, no claro", () => {
  for (const role of NEW) {
    const { stroke, soft, ink } = ROLE_COLORS[role];
    assert.ok(ratio(ink, PAPER) >= 4.5, `${role}: texto sobre o papel ${ratio(ink, PAPER).toFixed(2)}`);
    assert.ok(ratio(ink, soft) >= 4.5, `${role}: texto sobre o suave ${ratio(ink, soft).toFixed(2)}`);
    assert.ok(ratio(stroke, PAPER) >= 4.5, `${role}: traço sobre o papel ${ratio(stroke, PAPER).toFixed(2)}`);
    assert.ok(ratio(stroke, soft) >= 4.5, `${role}: traço sobre o suave ${ratio(stroke, soft).toFixed(2)}`);
  }
});

test("pessoa e ia: o traço e o texto pintados no escuro passam de 4,5:1 sobre o papel escuro e sobre o suave escuro", () => {
  const paper = EXPORT_LOOK.dark.paper;
  for (const role of NEW) {
    const stroke = six(darkColor(ROLE_COLORS[role].stroke));
    const ink = six(darkColor(ROLE_COLORS[role].ink));
    const soft = six(darkColor(ROLE_COLORS[role].soft));
    assert.ok(ratio(stroke, paper) >= 4.5, `${role}: traço sobre o papel ${ratio(stroke, paper).toFixed(2)}`);
    assert.ok(ratio(stroke, soft) >= 4.5, `${role}: traço sobre o suave ${ratio(stroke, soft).toFixed(2)}`);
    assert.ok(ratio(ink, paper) >= 4.5, `${role}: texto sobre o papel ${ratio(ink, paper).toFixed(2)}`);
    assert.ok(ratio(ink, soft) >= 4.5, `${role}: texto sobre o suave ${ratio(ink, soft).toFixed(2)}`);
  }
});

test("nenhuma cor dos papéis novos repete a de outro papel", () => {
  const seen = new Map<string, string>();
  for (const role of ROLES) {
    for (const hex of [ROLE_COLORS[role].stroke, ROLE_COLORS[role].soft]) {
      assert.equal(seen.get(hex), undefined, `${role} repete ${hex} de ${seen.get(hex)}`);
      seen.set(hex, role);
    }
  }
});

test("papel: pessoa e papel: ia valem em português, e role: person e role: ai em inglês", () => {
  const pt = parseCode('p "Revisora" [papel: pessoa]\nbot "Agente" [papel: ia]\np > bot');
  assert.deepEqual(pt.errors, []);
  assert.deepEqual(pt.diagram.nodes.map((n) => n.role), ["pessoa", "ia"]);
  const en = parseCode('p "Reviewer" [icon: user, role: person]\nbot "Agent" [icon: robot, role: ai]\np > bot');
  assert.deepEqual(en.errors, []);
  assert.deepEqual(en.diagram.nodes.map((n) => n.role), ["pessoa", "ia"]);
});

test("o desenho com os papéis novos pinta com a cor do papel e volta para o código com a palavra do papel", async () => {
  const source = 'p "Revisora" [papel: pessoa]\nbot "Agente" [papel: ia]\np > bot';
  const { elements } = await compileDiagram(parseCode(source).diagram, source);
  const scene = elements.map(toSceneElement) as unknown as (SceneElement & Record<string, any>)[];
  const fill = (id: string) => scene.find((e) => e.id === id)!.backgroundColor;
  assert.equal(fill("dsl-n-p"), ROLE_COLORS.pessoa.soft);
  assert.equal(fill("dsl-n-bot"), ROLE_COLORS.ia.soft);
  assert.match(codeFromScene(scene)!, /bot "Agente" \[papel: ia\]/);
  // Trocar o papel no painel de propriedades (customData.role) também repinta.
  const { patches } = restyleScene(scene, { role: { ids: ["dsl-n-p"], role: "ia" } });
  assert.equal(patches.get("dsl-n-p")?.customData?.role, "ia");
});

test("paleta de time salva com seis papéis abre: os dois novos ficam com a cor padrão", () => {
  const { pessoa: _p, ia: _i, ...old } = OUTE_STYLE.palette;
  const saved = { ...OUTE_STYLE, name: "Antiga", palette: old } as unknown as TeamStyle;
  assert.doesNotThrow(() => applyTeamStyle(saved));
  assert.equal(ROLE_COLORS.pessoa.stroke, "#7a4fb5");
  assert.equal(ROLE_COLORS.ia.stroke, "#09707a");
  applyTeamStyle(OUTE_STYLE);
});

test("papel hostil num arquivo de fora não vira papel: o painel e o repintor o ignoram", async () => {
  const { roleOf } = await import("../editor/style.ts");
  for (const hostil of ['ia"><img src=x onerror=alert(1)>', "pessoa ", "IA", "__proto__", "constructor", 7, null, { toString: () => "ia" }]) {
    assert.equal(roleOf({ customData: { role: hostil } } as never), null, String(hostil));
  }
  assert.equal(roleOf({ customData: { role: "ia" } } as never), "ia");
  const source = 'a "A" [papel: pessoa]\nb "B" [papel: ia]\na > b';
  const { elements } = await compileDiagram(parseCode(source).diagram, source);
  const scene = elements.map(toSceneElement) as unknown as (SceneElement & Record<string, any>)[];
  for (const e of scene) if (e.customData?.dsl?.k === "node") e.customData.role = 'ia"><script>';
  assert.doesNotThrow(() => restyleScene(scene, { style: { color: "strong" } }));
});

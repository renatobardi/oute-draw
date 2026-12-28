// Peças isométricas (#451): cada uma é uma imagem só, com três tons e contorno que o papel e o estilo escolhem.
import assert from "node:assert/strict";
import { test } from "node:test";

import { toSceneElement } from "../engine/draw.ts";
import { compileDiagram } from "./compile.ts";
import type { SceneElement } from "./decompile.ts";
import { iconFile, isIconId, pieceFile } from "./icons.ts";
import { codeFromScene, parseCode, restyleScene } from "./index.ts";
import { pieceNode, PIECE_SIZE } from "./pieceNode.ts";
import { PIECE_FRAME, PIECE_KITS, PIECES, pieceSvg, pieceTones } from "./pieces/index.ts";
import { ARCHITECTURE } from "./pieces/architecture.ts";
import { searchIcons } from "./search.ts";
import { ROLE_COLORS } from "./colors.ts";

type El = SceneElement & Record<string, any>;
const svgOf = (dataURL: string) => Buffer.from(dataURL.split(",")[1], "base64").toString("utf8");
const NAMES = ["servidor", "rack", "portao", "fila", "silo", "nuvem", "tela", "escudo"];
const IDS = ["server", "rack", "gate", "queue", "silo", "cloud", "screen", "shield"];

test("o kit de arquitetura tem as oito peças, e cada uma é um SVG de caminhos de cor chapada", () => {
  assert.deepEqual(ARCHITECTURE.map((p) => p.id), IDS);
  assert.deepEqual(PIECES.map((p) => p.id), IDS);
  assert.deepEqual(PIECE_KITS.map((k) => k.title), ["Arquitetura"]);
  for (const piece of PIECES) {
    const svg = pieceSvg(piece.id, pieceTones("servico", "pastel"))!;
    // O que o pintor do servidor aceita: nada de gradiente, máscara, recorte, texto, imagem nem `currentColor`.
    assert.doesNotMatch(svg, /gradient|mask|clip|<text|<image|<use|<style|currentColor|url\(|opacity/i, piece.id);
    assert.deepEqual([...new Set(svg.match(/<(\w+)/g))], ["<svg", "<path"], piece.id);
    assert.match(svg, new RegExp(`viewBox="0 0 ${PIECE_FRAME} ${PIECE_FRAME}"`));
    // Cabe no quadro, com a margem do contorno: todo número de caminho fica entre 0 e 64.
    for (const d of svg.match(/ d="[^"]+"/g)!) for (const m of d.matchAll(/-?\d+(\.\d+)?/g)) assert.ok(Math.abs(+m[0]) <= PIECE_FRAME, `${piece.id}: ${m[0]}`);
    // As três faces e o contorno aparecem: os tons da peça são todos usados.
    const tones = pieceTones("servico", "pastel");
    assert.ok(svg.includes(`fill="${tones.left}"`) && svg.includes(`stroke="${tones.stroke}"`), piece.id);
  }
});

test("trocar o papel ou o estilo recolore a peça", () => {
  const seen = new Set<string>();
  for (const role of Object.keys(ROLE_COLORS) as (keyof typeof ROLE_COLORS)[]) {
    for (const mode of ["pastel", "strong", "outline"] as const) {
      const svg = pieceSvg("server", pieceTones(role, mode))!;
      assert.ok(!seen.has(svg), `${role} ${mode} repete outro`);
      seen.add(svg);
    }
  }
  assert.equal(seen.size, Object.keys(ROLE_COLORS).length * 3);
  // O arquivo guardado leva o papel e o modo no id: outra cor, outro arquivo.
  assert.notEqual(pieceFile("piece:server", "servico", "pastel")!.id, pieceFile("piece:server", "dados", "pastel")!.id);
  assert.notEqual(pieceFile("piece:server", "servico", "pastel")!.id, pieceFile("piece:server", "servico", "strong")!.id);
  assert.equal(pieceFile("piece:nao-existe", "servico", "pastel"), null);
  assert.equal(pieceFile("server", "servico", "pastel"), null);
});

test("a peça posta pela biblioteca é uma imagem só, e o papel e o estilo a repintam", () => {
  const made = pieceNode({ icon: "piece:server", cx: 100, cy: 80, id: () => "p1" })!;
  assert.equal(made.elements.length, 1);
  const el = made.elements[0] as El;
  assert.equal(el.type, "image");
  assert.deepEqual(el.customData, { icon: "piece:server", role: "servico" });
  assert.equal([el.x, el.y, el.width, el.height].join(), [100 - PIECE_SIZE / 2, 80 - PIECE_SIZE / 2, PIECE_SIZE, PIECE_SIZE].join());
  assert.equal(el.fileId, made.file.id);
  assert.equal(pieceNode({ icon: "piece:nao-existe", cx: 0, cy: 0, id: () => "x" }), null);
  assert.equal(pieceNode({ icon: "server", cx: 0, cy: 0, id: () => "x" }), null);

  const apply = (list: El[], change: Parameters<typeof restyleScene>[1]) => {
    const { patches, files } = restyleScene(list, change);
    return { elements: list.map((e) => ({ ...e, ...patches.get(e.id) })) as El[], files, patches };
  };
  const first = svgOf(made.file.dataURL);
  // Estilo: forte e contorno dão outro arquivo, com outros tons.
  const strong = apply([el], { style: { color: "strong" } });
  assert.equal(strong.files.length, 1);
  assert.notEqual(strong.elements[0].fileId, el.fileId);
  assert.notEqual(svgOf(strong.files[0].dataURL), first);
  const outline = apply(strong.elements, { style: { color: "outline" } });
  assert.notEqual(outline.elements[0].fileId, strong.elements[0].fileId);
  // Papel: outro papel, outro arquivo, e o contorno é o do papel.
  const dados = apply([{ ...el, customData: { icon: "piece:server", role: "dados" } }], { style: { color: "pastel" } });
  const svg = svgOf(dados.files[0].dataURL);
  assert.notEqual(svg, first);
  assert.ok(svg.includes(pieceTones("dados", "pastel").stroke));
  // O desenho não anda nem muda de tamanho.
  for (const out of [strong, outline, dados]) assert.deepEqual([out.elements[0].x, out.elements[0].y, out.elements[0].width, out.elements[0].height], [el.x, el.y, el.width, el.height]);
  // Peça de um arquivo de fora com id que não existe: fica como está.
  assert.equal(apply([{ ...el, customData: { icon: "piece:zzz", role: "dados" } }], { style: { color: "strong" } }).patches.size, 0);
});

test("a linguagem entende peca-servidor e piece-server, e o código volta o mesmo", async () => {
  for (const [i, name] of NAMES.entries()) {
    const pt = parseCode(`a [icone: peca-${name}]`);
    assert.deepEqual(pt.errors, [], name);
    assert.equal(pt.diagram.nodes[0].icon, `piece:${IDS[i]}`);
    const en = parseCode(`a [icon: piece-${IDS[i]}]`);
    assert.deepEqual(en.errors, [], IDS[i]);
    assert.equal(en.diagram.nodes[0].icon, `piece:${IDS[i]}`);
    assert.ok(isIconId(`piece:${IDS[i]}`));
  }
  assert.equal(isIconId("piece:"), false);
  assert.equal(isIconId("piece:nao-existe"), false);
  assert.equal(isIconId("piece:__proto__"), false);
  assert.match(parseCode("a [icone: peca-nao-existe]").errors[0].message, /peca-servidor/);

  const code = 'a [icone: peca-servidor, papel: dados]\nb [icone: piece-gate]\na > b\n';
  const { elements, files } = await compileDiagram(parseCode(code).diagram, code);
  const scene = elements.map(toSceneElement) as unknown as El[];
  assert.equal(codeFromScene(scene), code);
  // O quadrado do nó guarda a peça (o desenho todo vem dela) e não se pinta.
  const tile = scene.find((e) => e.id === "dsl-n-a")!;
  const image = scene.find((e) => e.id === "dsl-n-a-icon")!;
  assert.equal(tile.strokeColor, "transparent");
  assert.equal(tile.backgroundColor, "transparent");
  assert.deepEqual([image.x, image.y, image.width, image.height], [tile.x, tile.y, tile.width, tile.height]);
  // Papel do nó: o arquivo da peça traz os tons de "dados".
  const file = files.find((f) => f.id === image.fileId) ?? restyleScene(scene, { style: { color: "pastel" } }).files.find((f) => f.id.startsWith("dsl-piece-server-dados"));
  assert.ok(file, "arquivo da peça");
  assert.ok(svgOf(file.dataURL).includes(pieceTones("dados", "pastel").stroke));
  // Trocar o estilo repinta a peça e deixa o quadrado transparente.
  const strong = restyleScene(scene, { style: { color: "strong" } });
  assert.equal(strong.patches.get("dsl-n-a")?.backgroundColor ?? "transparent", "transparent");
  assert.ok(strong.files.some((f) => f.id === "dsl-piece-server-dados-strong"));
  assert.ok(strong.files.some((f) => f.id === "dsl-piece-gate-externo-strong"));
});

test("a Biblioteca mostra um grupo próprio de peças, achado pelo nome em português ou inglês", () => {
  const all = searchIcons("");
  assert.equal(all.pieces.length, 1);
  assert.equal(all.pieces[0].title, "Arquitetura");
  assert.deepEqual(all.pieces[0].hits.map((h) => h.name), ["Servidor", "Rack", "Portão", "Fila", "Silo", "Nuvem", "Tela", "Escudo"]);
  assert.deepEqual(searchIcons("portao").pieces[0].hits.map((h) => h.icon), ["piece:gate"]);
  assert.deepEqual(searchIcons("shield").pieces[0].hits.map((h) => h.icon), ["piece:shield"]);
  assert.deepEqual(searchIcons("zzzz").pieces, []);
  // As peças não entram entre os ícones comuns.
  assert.ok(all.generic.every((h) => !h.icon.startsWith("piece:")));
});

test("iconFile de uma peça devolve a figura e nunca a recusa", () => {
  const file = iconFile("piece:silo", "#000000")!;
  assert.equal(file.mimeType, "image/svg+xml");
  assert.ok(file.id.startsWith("dsl-piece-silo-"));
});

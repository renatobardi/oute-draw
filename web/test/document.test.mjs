// A aba Documento (issue #21): sincronia, figuras e exportação, sem navegador.
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";

import { strFromU8, unzipSync } from "fflate";
import { MarkdownManager } from "@tiptap/markdown";
import * as Y from "yjs";

import { figureElements, figureFor, figureKey } from "../src/document/figures.ts";
import { markdownFile, toMarkdown } from "../src/document/markdown.ts";
import { Figure, baseExtensions, figuresIn } from "../src/document/schema.ts";
import { COMPACT_AT, DocSync, fromBase64, toBase64 } from "../src/document/sync.ts";

// ---------------------------------------------------------------- sincronia

const tick = () => new Promise((resolve) => setImmediate(resolve));
const settle = async () => {
  for (let i = 0; i < 10; i++) await tick();
};

/** O servidor: um registro que só cresce, como o de internal/store/documents.go. */
const fakeStore = () => {
  const s = {
    log: [],
    seq: 0,
    fail: null,
    compactions: 0,
    load: async () => {
      if (s.fail) throw s.fail;
      return { updates: s.log.map((r) => r.u), last: s.seq };
    },
    append: async (u) => {
      if (s.fail) throw s.fail;
      s.log.push({ id: ++s.seq, u: toBase64(u) });
    },
    compact: async (last, u) => {
      s.compactions++;
      s.log = [{ id: ++s.seq, u: toBase64(u) }, ...s.log.filter((r) => r.id > last)];
    },
    text: () => {
      const doc = new Y.Doc();
      for (const r of s.log) Y.applyUpdate(doc, fromBase64(r.u));
      return doc.getText("t").toString();
    },
  };
  return s;
};

/** O Awareness tem um relógio próprio: sem isto o processo do teste não termina. */
const opened = [];
afterEach(() => {
  for (const sync of opened.splice(0)) sync.awareness.destroy();
});

/** Uma sala: entrega a todos menos a quem mandou; quem só lê não manda `doc` nem `doc-cursor` (ws.go). */
const room = () => {
  const people = new Map();
  return {
    people,
    join(id, store, { canEdit = true } = {}) {
      const seen = { states: [], saves: [], notices: [], online: true };
      const sync = new DocSync(store, canEdit, {
        send: (m) => {
          if (!seen.online || (!canEdit && (m.t === "doc" || m.t === "doc-cursor"))) return;
          const wire = JSON.parse(JSON.stringify(m));
          for (const [other, p] of people) {
            if (other !== id && p.seen.online && (!m.to || m.to === other)) p.sync.handle(id, wire);
          }
        },
        onState: (s) => seen.states.push(s),
        onSave: (s) => seen.saves.push(s),
        onNotice: (s) => seen.notices.push(s),
      });
      opened.push(sync);
      const person = { sync, seen, text: () => sync.doc.getText("t").toString(), type: (at, s) => sync.doc.getText("t").insert(at, s) };
      people.set(id, person);
      return person;
    },
  };
};

test("duas pessoas escrevem ao vivo e as duas escritas ficam", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const store = fakeStore();
  const r = room();
  const [a, b] = [r.join("a", store), r.join("b", store)];
  a.sync.start();
  b.sync.start();
  await settle();
  a.type(0, "oi");
  b.type(2, " você");
  assert.equal(a.text(), "oi você");
  assert.equal(b.text(), "oi você");
  assert.equal(store.log.length, 0, "a gravação espera uma pausa");
  t.mock.timers.tick(1200);
  await settle();
  assert.equal(store.text(), "oi você");
  assert.equal(a.seen.saves.at(-1), "saved");
});

test("quem abre depois recebe o que ainda não foi gravado", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const store = fakeStore();
  const r = room();
  const a = r.join("a", store);
  a.sync.start();
  await settle();
  a.type(0, "rascunho");
  const reader = r.join("leitor", store, { canEdit: false });
  reader.sync.start();
  await settle();
  assert.equal(reader.text(), "rascunho");
  assert.deepEqual(reader.seen.states, ["loading", "ready"]);
});

test("quem só lê não manda nem grava nada", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const store = fakeStore();
  const reader = room().join("leitor", store, { canEdit: false });
  reader.sync.start();
  await settle();
  reader.type(0, "x");
  t.mock.timers.tick(10_000);
  await settle();
  assert.equal(store.log.length, 0);
});

test("a queda de conexão junta as duas metades na volta", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const store = fakeStore();
  const r = room();
  const [a, b] = [r.join("a", store), r.join("b", store)];
  a.sync.start();
  b.sync.start();
  await settle();
  a.seen.online = false;
  store.fail = Object.assign(new Error("rede"), { status: 0 });
  a.type(0, "A");
  b.type(0, "B");
  t.mock.timers.tick(1200);
  await settle();
  assert.equal(a.seen.saves.at(-1), "error");
  store.fail = null;
  a.seen.online = true;
  a.sync.start(); // o "hello" do socket
  await settle();
  assert.equal(a.text().length, 2);
  assert.equal(a.text(), b.text());
  t.mock.timers.tick(5000);
  await settle();
  assert.equal(store.text(), a.text());
  assert.equal(a.seen.saves.at(-1), "saved");
});

test("se quem escreveu sai sem gravar, quem ficou grava", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const store = fakeStore();
  const r = room();
  const [a, b] = [r.join("a", { ...store, append: () => new Promise(() => undefined) }), r.join("b", store)];
  a.sync.start();
  b.sync.start();
  await settle();
  a.type(0, "quase perdido");
  r.people.delete("a");
  b.sync.peerLeft("a");
  t.mock.timers.tick(2000);
  await settle();
  t.mock.timers.tick(1200);
  await settle();
  assert.equal(store.text(), "quase perdido");
});

test("reabrir um documento em dia não grava de novo, nem com texto apagado", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const store = fakeStore();
  const a = room().join("a", store);
  a.sync.start();
  await settle();
  a.type(0, "abc");
  a.sync.doc.getText("t").delete(1, 1);
  t.mock.timers.tick(1200);
  await settle();
  assert.equal(store.log.length, 1);
  const again = room().join("a", store);
  again.sync.start();
  again.sync.start();
  await settle();
  t.mock.timers.tick(10_000);
  await settle();
  assert.equal(again.text(), "ac");
  assert.equal(store.log.length, 1);
});

test("falha ao abrir avisa e tenta de novo", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const store = fakeStore();
  store.fail = new Error("fora do ar");
  const a = room().join("a", store);
  a.sync.start();
  await settle();
  assert.deepEqual(a.seen.states, ["loading", "failed"]);
  store.fail = null;
  t.mock.timers.tick(5000);
  await settle();
  assert.equal(a.seen.states.at(-1), "ready");
});

test("documento grande demais: avisa uma vez e continua mostrando o erro", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const store = fakeStore();
  const a = room().join("a", store);
  a.sync.start();
  await settle();
  store.fail = Object.assign(new Error("413"), { status: 413 });
  a.type(0, "x");
  for (const wait of [1200, 5000, 5000]) {
    t.mock.timers.tick(wait);
    await settle();
  }
  assert.equal(a.seen.notices.length, 1);
  assert.equal(a.seen.saves.at(-1), "error");
});

test("registro longo é compactado sem mudar o texto; com um pedaço estragado, não", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const store = fakeStore();
  const doc = new Y.Doc();
  doc.on("update", (u) => store.log.push({ id: ++store.seq, u: toBase64(u) }));
  for (let i = 0; i < COMPACT_AT; i++) doc.getText("t").insert(i, "x");
  const broken = { ...store, load: async () => ({ updates: [...store.log.map((r) => r.u), toBase64(Uint8Array.of(255, 255, 255))], last: store.seq }) };
  const b = room().join("b", broken);
  b.sync.start();
  await settle();
  assert.equal(b.text().length, COMPACT_AT, "o resto do documento abre");
  assert.equal(store.compactions, 0);
  const a = room().join("a", store);
  a.sync.start();
  await settle();
  assert.equal(store.compactions, 1);
  assert.equal(store.log.length, 1);
  assert.equal(store.text(), "x".repeat(COMPACT_AT));
});

test("mensagem estragada da sala é ignorada", async () => {
  const a = room().join("a", fakeStore());
  for (const m of [{ t: "doc", u: "%%%" }, { t: "doc", u: "////" }, { t: "doc-sync", sv: "////" }, { t: "doc-cursor", u: "////" }, { t: "doc" }]) {
    assert.doesNotThrow(() => a.sync.handle("z", m));
  }
  await a.sync.dispose();
});

test("ao sair da página vai também o que estava sendo gravado", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const store = fakeStore();
  const sent = [];
  const a = room().join("a", { ...store, append: (u, keepalive) => (sent.push({ u, keepalive }), new Promise(() => undefined)) });
  a.sync.start();
  await settle();
  a.type(0, "um");
  t.mock.timers.tick(1200);
  a.type(2, " dois");
  a.sync.flushOnUnload();
  const doc = new Y.Doc();
  Y.applyUpdate(doc, sent.at(-1).u);
  assert.equal(sent.at(-1).keepalive, true);
  assert.equal(doc.getText("t").toString(), "um dois");
});

test("o cursor de quem sai desaparece", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const store = fakeStore();
  const r = room();
  const [a, b] = [r.join("a", store), r.join("b", store)];
  a.sync.awareness.setLocalStateField("user", { name: "Ana" });
  assert.equal(b.sync.awareness.getStates().get(a.sync.doc.clientID)?.user.name, "Ana");
  b.sync.peerLeft("a");
  assert.equal(b.sync.awareness.getStates().has(a.sync.doc.clientID), false);
});

test("aviso de que o documento mudou no servidor: busca, e o que se digita e ainda não foi gravado fica", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const store = fakeStore();
  const r = room();
  const [a, reader] = [r.join("a", store), r.join("leitor", store, { canEdit: false })];
  a.sync.start();
  reader.sync.start();
  await settle();
  a.type(0, "pessoa");
  // O agente grava a partir do que está no servidor, sem o que a pessoa ainda não gravou.
  const agent = new Y.Doc();
  agent.getText("t").insert(0, "agente ");
  await store.append(Y.encodeStateAsUpdate(agent));
  await Promise.all([a.sync.storedChanged(), reader.sync.storedChanged()]);
  for (const who of [a, reader]) {
    assert.ok(who.text().includes("agente ") && who.text().includes("pessoa"), who.text());
  }
  assert.equal(store.log.length, 1, "quem só recebeu não grava de volta");
  t.mock.timers.tick(1200);
  await settle();
  assert.ok(store.text().includes("agente ") && store.text().includes("pessoa"), store.text());
});

test("avisos em sequência: um pedido por vez, e o último sempre é buscado", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const store = fakeStore();
  const reader = room().join("leitor", store, { canEdit: false });
  reader.sync.start();
  await settle();
  const load = store.load;
  let loads = 0;
  let release;
  store.load = async () => {
    loads++;
    const log = await load(); // o que havia quando o pedido saiu
    if (loads === 1) await new Promise((resolve) => (release = resolve));
    return log;
  };
  const first = reader.sync.storedChanged();
  await settle();
  const agent = new Y.Doc();
  agent.getText("t").insert(0, "depois");
  await store.append(Y.encodeStateAsUpdate(agent));
  for (let i = 0; i < 20; i++) void reader.sync.storedChanged();
  release();
  await first;
  assert.equal(loads, 2);
  assert.equal(reader.text(), "depois");
});

// ---------------------------------------------------------------- figuras

const el = (id, over = {}) => ({ id, type: "rectangle", x: 0, y: 0, width: 10, height: 10, version: 1, versionNonce: 1, isDeleted: false, frameId: null, ...over });
const slide = el("s1", { type: "frame", width: 400, height: 300 });
const inside = el("in", { frameId: "s1", x: 20, y: 20 });
const outside = el("out", { x: 5000, y: 5000 });
const slideRef = { source: "slide", ids: ["s1"] };

test("a figura de um slide muda quando o slide muda, e só então", () => {
  const key = (els, files = {}) => figureKey(els, files, slideRef);
  const before = key([slide, inside, outside]);
  assert.notEqual(before, "");
  assert.equal(key([slide, inside, { ...outside, version: 9 }]), before, "longe do slide não conta");
  assert.notEqual(key([slide, { ...inside, version: 2 }, outside]), before, "elemento editado");
  assert.notEqual(key([slide, { ...inside, versionNonce: 2 }, outside]), before, "mesma versão, outra edição");
  assert.notEqual(key([slide, inside, el("novo", { frameId: "s1" }), outside]), before, "elemento novo");
  assert.notEqual(key([slide, { ...inside, isDeleted: true }, outside]), before, "elemento apagado");
  assert.notEqual(key([{ ...slide, version: 2 }, inside, outside]), before, "o próprio slide");
  const photo = el("foto", { type: "image", fileId: "f", frameId: "s1" });
  assert.notEqual(key([slide, photo]), key([slide, photo], { f: {} }), "a imagem chegou");
  assert.equal(key([{ ...slide, isDeleted: true }, inside]), "", "slide apagado");
});

test("uma linha que começa fora e passa pelo slide conta", () => {
  const line = el("l", { type: "line", x: 500, y: 100, width: 300, height: 0 });
  assert.ok(figureElements([slide, line, outside], slideRef).includes(line));
});

test("a figura de uma seleção leva o texto preso e some com os elementos", () => {
  const label = el("t", { type: "text", containerId: "in" });
  const ref = figureFor([inside]);
  assert.deepEqual(ref, { source: "selection", ids: ["in"] });
  assert.deepEqual(figureElements([inside, label, outside], ref).map((e) => e.id), ["in", "t"]);
  assert.equal(figureKey([{ ...inside, isDeleted: true }, outside], {}, ref), "");
  assert.deepEqual(figureFor([slide]), slideRef);
  assert.equal(figureFor([slide, inside]).source, "selection");
});

// ---------------------------------------------------------------- Markdown

const text = (s, ...marks) => ({ type: "text", text: s, ...(marks.length && { marks }) });
const p = (...content) => ({ type: "paragraph", content });
const cell = (type, ...content) => ({ type, content: [p(...content)] });
test("figura de seleção: muda quando só o slide que a recorta muda", () => {
  const slide = { id: "s1", type: "frame", isDeleted: false, frameId: null, x: 0, y: 0, width: 400, height: 300, version: 1, versionNonce: 1 };
  const inside = { id: "out", type: "ellipse", isDeleted: false, frameId: "s1", x: 350, y: 100, width: 100, height: 80, version: 1, versionNonce: 1 };
  const ref = { source: "selection", ids: ["out"] };
  const before = figureKey([slide, inside], {}, ref);

  assert.notEqual(figureKey([{ ...slide, width: 380, version: 2 }, inside], {}, ref), before);
  assert.notEqual(figureKey([{ ...slide, isDeleted: true, version: 2 }, inside], {}, ref), before);
  // Sem nada escolhido no canvas, o slide sozinho não segura a figura.
  assert.equal(figureKey([slide], {}, ref), "");
});

const figure = (caption) => ({ type: "figure", attrs: { source: "slide", ids: ["s1"], caption } });
const doc = (...content) => ({ type: "doc", content });

const sample = doc(
  { type: "heading", attrs: { level: 2 }, content: [text("Decisão")] },
  p(text("Veja o "), text("guia", { type: "link", attrs: { href: "https://oute.pro/guia" } }), text(" e "), text("rode", { type: "bold" })),
  { type: "table", content: [{ type: "tableRow", content: [cell("tableHeader", text("Opção")), cell("tableHeader", text("Custo"))] }, { type: "tableRow", content: [cell("tableCell", text("a|b")), cell("tableCell", text("baixo"))] }] },
  { type: "codeBlock", attrs: { language: "go" }, content: [text("fmt.Println(1)")] },
);

test("títulos, tabela, código e links saem em Markdown", () => {
  const md = toMarkdown(sample);
  assert.match(md, /^## Decisão$/m);
  assert.match(md, /\[guia\]\(https:\/\/oute\.pro\/guia\)/);
  assert.match(md, /\*\*rode\*\*/);
  assert.match(md, /^\| a\\\|b +\| baixo +\|$/m);
  assert.match(md, /^```go\nfmt\.Println\(1\)\n```$/m);
});

const manager = new MarkdownManager({ extensions: [...baseExtensions, Figure] });

test("texto que parece Markdown continua texto", () => {
  for (const s of ["# não é título", "1. não é lista", "2) nem esta", "- nem esta", "+ nem esta", "---", "===", "> nem citação"]) {
    const back = manager.parse(toMarkdown(doc(p(text(s)))));
    assert.equal(back.content[0].type, "paragraph", s);
    assert.equal(back.content[0].content.map((c) => c.text).join(""), s);
  }
  const wrapped = manager.parse(toMarkdown(doc(p(text("fim"), { type: "hardBreak" }, text("# não é título")))));
  assert.ok(wrapped.content.every((n) => n.type === "paragraph"));
});

test("crases dentro do código não fecham o bloco", () => {
  const code = "```\ntexto\n````\n";
  const back = manager.parse(toMarkdown(doc({ type: "codeBlock", attrs: { language: "md" }, content: [text(code.trimEnd())] })));
  assert.equal(back.content.length, 1);
  assert.equal(back.content[0].content[0].text, code.trimEnd());
});

test("sem figuras sai um .md; com figuras, um .zip com os SVGs", async () => {
  const plain = markdownFile(sample, []);
  assert.equal(plain.ext, "md");
  assert.equal(await plain.blob.text(), toMarkdown(sample));

  const withFigures = doc(figure("Visão [geral]"), p(text("meio")), figure("Sumiu"), figure(""));
  assert.equal(figuresIn(withFigures).length, 3);
  const { blob, ext } = markdownFile(withFigures, ["<svg>1</svg>", null, "<svg>3</svg>"]);
  assert.equal(ext, "zip");
  const files = unzipSync(new Uint8Array(await blob.arrayBuffer()));
  assert.deepEqual(Object.keys(files).sort(), ["documento.md", "figuras/figura-1.svg", "figuras/figura-3.svg"]);
  assert.equal(strFromU8(files["figuras/figura-3.svg"]), "<svg>3</svg>");
  const md = strFromU8(files["documento.md"]);
  assert.match(md, /!\[Visão \\\[geral\\\]\]\(figuras\/figura-1\.svg\)/);
  assert.match(md, /\*Sumiu \(figura indisponível\)\*/);
  assert.match(md, /!\[Figura\]\(figuras\/figura-3\.svg\)/);
});

// ---------------------------------------------------------------- o que um convidado pode ter escrito

test("documento hostil: atributos de tabela, link e código não saem do esquema", async () => {
  const { getSchema } = await import("@tiptap/core");
  const { yXmlFragmentToProseMirrorRootNode } = await import("@tiptap/y-tiptap");
  const { DOMSerializer } = await import("@tiptap/pm/model");
  const { Window } = await import("happy-dom");
  const schema = getSchema([...baseExtensions, Figure]);
  const doc = new Y.Doc();
  const root = doc.getXmlFragment("document");
  const el = (name, attrs = {}, children = []) => {
    const e = new Y.XmlElement(name);
    for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
    e.insert(0, children);
    return e;
  };
  const text = (s, marks = {}) => {
    const t = new Y.XmlText();
    t.insert(0, s, marks);
    return t;
  };
  const cell = (attrs, s) => el("tableCell", attrs, [el("paragraph", {}, [text(s)])]);
  const spans = [1e9, 101, 0, -1, 1.5, "7", null, NaN, { valueOf: 3 }];
  root.insert(0, [
    el("table", {}, [el("tableRow", {}, [cell({ colspan: 2, rowspan: 1 }, "fica"), ...spans.flatMap((v) => [cell({ colspan: v }, "sai"), cell({ rowspan: v }, "sai")])])]),
    el("paragraph", {}, [
      text("um link", { link: { href: "https://exemplo.test/", target: "_self", rel: "opener", class: "fixed inset-0 z-50", title: "x" } }),
      text("outro", { link: { href: "javascript:alert(1)", class: "fixed" } }),
    ]),
    el("codeBlock", { language: "js fixed inset-0 z-50" }, [text("a()")]),
    el("codeBlock", { language: "c++" }, [text("b()")]),
  ]);

  const started = performance.now();
  const node = yXmlFragmentToProseMirrorRootNode(root, schema);
  const { document } = new Window();
  const out = document.createElement("div");
  out.append(DOMSerializer.fromSchema(schema).serializeFragment(node.content, { document }));
  const html = out.innerHTML;
  assert.ok(performance.now() - started < 5000);

  assert.ok(html.includes("fica") && !html.includes("sai"), "só a célula com tamanho possível fica");
  assert.equal(out.querySelectorAll("td").length, 1);
  assert.equal(out.querySelector("td").getAttribute("colspan"), "2");
  const [good, bad] = out.querySelectorAll("a");
  assert.equal(good.getAttribute("href"), "https://exemplo.test/");
  assert.equal(bad.getAttribute("href"), "");
  for (const a of [good, bad]) {
    assert.equal(a.getAttribute("target"), "_blank");
    assert.equal(a.getAttribute("rel"), "noopener noreferrer");
    assert.equal(a.getAttribute("class"), null);
    assert.equal(a.getAttribute("title"), null);
  }
  assert.deepEqual([...out.querySelectorAll("code")].map((c) => c.getAttribute("class")), [null, "language-c++"]);
});

test("tabela colada com tamanho de célula impossível entra com um que serve", async () => {
  const { getSchema } = await import("@tiptap/core");
  const { DOMParser } = await import("@tiptap/pm/model");
  const { Window } = await import("happy-dom");
  const { document } = new Window();
  const page = document.createElement("div");
  page.innerHTML = '<table><tbody><tr><td colspan="0">a</td><td colspan="9999">b</td><td colspan="3" rowspan="x">c</td><td>d</td></tr></tbody></table>';
  const cells = [];
  DOMParser.fromSchema(getSchema([...baseExtensions, Figure])).parse(page).descendants((n) => void (n.type.name === "tableCell" && cells.push([n.textContent, n.attrs.colspan, n.attrs.rowspan])));
  assert.deepEqual(cells, [["a", 1, 1], ["b", 100, 1], ["c", 3, 1], ["d", 1, 1]]);
});

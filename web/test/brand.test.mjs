import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { crc32 } from "node:zlib";
import { test } from "node:test";

import { OWN_FONTS, engineAssets, invoker, rewrite } from "../engine-assets.mjs";
import { DRAW_MIME, brandSvg, renameFamilies, renameInCss, shortcutAction, withPngMetadata } from "../src/engine/brand.ts";

const dist = new URL("../node_modules/@excalidraw/excalidraw/dist/prod/", import.meta.url);
const library = () =>
  readdirSync(dist)
    .filter((f) => f.endsWith(".js"))
    .map((f) => readFileSync(new URL(f, dist), "utf8"));

test("o build tira da biblioteca as fontes manuscritas, o CDN, o roxo e o nome do quadro", () => {
  const total = { fonts: 0, cdn: 0, colors: 0, frame: 0, arrow: 0, scene: 0, element: 0, eyedropper: 0, text: 0 };
  let out = "";
  for (const code of library()) {
    const res = rewrite(code);
    for (const k of Object.keys(total)) total[k] += res.found[k];
    out += res.code;
  }
  for (const [what, n] of Object.entries(total)) assert.ok(n > 0, `nenhuma troca de ${what}`);
  assert.doesNotMatch(out, /\.\/fonts\/(Virgil|Excalifont|ComicShanns|Lilita|Xiaolai|Nunito)\//);
  assert.doesNotMatch(out, /esm\.sh\//);
  assert.doesNotMatch(out, /#6965db|#5e5ad8|105, ?101, ?219/i);
  assert.doesNotMatch(out, /"Frame":"AI Frame"/);
  // A ponta dos conectores é pequena (#18).
  assert.match(out, /case"triangle":return 9;case"arrow":return 25;/);
  // Os ganchos do tema escuro (#66): um no canvas da cena e um par no canvas de cada elemento.
  assert.equal(total.scene, 1);
  assert.equal(total.element, 1);
  for (const hook of ["scene", "before", "after"]) assert.equal(out.split(`__drawDark?.${hook}(`).length, 2, hook);
  // O conta-gotas: uma guarda ao abrir, uma na amostra arrastando e uma na amostra do clique.
  assert.equal(total.eyedropper, 3);
  assert.match(out, /"openEyeDropper",\(\{type:\w+\}\)=>\{if\(globalThis\.__drawDark\?\.dark\(\)\)return;/);
  assert.match(out, /\(globalThis\.__drawDark\?\.dark\(\)\?\(\)=>\{\}:\w+\.onChange\)\(\w+,\w+,\w+\.selectedElements,/);
  assert.match(out, /globalThis\.__drawDark\?\.dark\(\)\?(\w+)\.onCancel\(\):\1\.onSelect\(/);
  // A cola do wasm das fontes não monta função a partir de texto (a política de conteúdo recusa).
  assert.equal(total.text, 3);
  assert.doesNotMatch(out, /new Function\(|\(Function,/);
});

test("o invocador sem texto faz o mesmo que a função que a biblioteca montava", () => {
  const calls = [];
  const type = (name, dtor) => ({ name, toWireType: (destructors, v) => (destructors?.push((x) => calls.push(`pilha ${x}`), `${name}:${v}`), `${name}:${v}`), fromWireType: (v) => `ret(${v})`, destructorFunction: dtor });
  const fail = (m) => {
    throw new Error(m);
  };
  const run = (destructors) => {
    while (destructors.length) {
      const value = destructors.pop();
      destructors.pop()(value);
    }
  };
  // A mesma montagem da biblioteca, com `new Function`, para comparar (o teste não roda sob a política).
  const original = (names, values, body) => new Function(...names, body)(...values);
  const cases = [
    { method: false, stack: false, returns: true, dtors: [null, null] },
    { method: true, stack: false, returns: true, dtors: [(v) => calls.push(`dtor ${v}`), null] },
    { method: true, stack: true, returns: false, dtors: [undefined, null] },
    { method: false, stack: false, returns: false, dtors: [(v) => calls.push(`dtor ${v}`), (v) => calls.push(`dtor ${v}`)] },
  ];
  for (const c of cases) {
    const klass = type("classe", c.method && !c.stack ? (v) => calls.push(`dtor ${v}`) : null);
    const args = c.dtors.map((d, i) => type(`t${i}`, d));
    const names = ["throwBindingError", "invoker", "fn", "runDestructors", "retType", "classParam"];
    const values = [fail, (fn, ...wired) => (calls.push(`invoker ${fn} ${wired.join(" ")}`), "rv"), "fn#7", run, type("retorno", null), klass];
    const where = c.stack ? "destructors" : "null";
    let body = `return function f(arg0, arg1) {\nif (arguments.length !== 2) {\nthrowBindingError('function f called with ' + arguments.length + ' arguments, expected 2 args!');\n}\n`;
    if (c.stack) body += "var destructors = [];\n";
    if (c.method) body += `var thisWired = classParam.toWireType(${where}, this);\n`;
    args.forEach((a, i) => {
      body += `var arg${i}Wired = argType${i}.toWireType(${where}, arg${i}); // ${a.name}\n`;
      names.push(`argType${i}`);
      values.push(a);
    });
    body += `${c.returns ? "var rv = " : ""}invoker(fn${c.method ? ", thisWired" : ""}, arg0Wired, arg1Wired);\n`;
    if (c.stack) body += "runDestructors(destructors);\n";
    else {
      if (c.method && klass.destructorFunction) {
        body += "thisWired_dtor(thisWired); // classe\n";
        names.push("thisWired_dtor");
        values.push(klass.destructorFunction);
      }
      args.forEach((a, i) => {
        if (a.destructorFunction === null) return;
        body += `arg${i}Wired_dtor(arg${i}Wired); // ${a.name}\n`;
        names.push(`arg${i}Wired_dtor`);
        values.push(a.destructorFunction);
      });
    }
    if (c.returns) body += "var ret = retType.fromWireType(rv);\nreturn ret;\n";
    body += "}\n";
    const outcome = (fn) => {
      calls.length = 0;
      const result = fn.call("isto", "x", "y");
      return { result, calls: [...calls] };
    };
    const want = outcome(original(names, values, body));
    assert.ok(want.calls.some((line) => line.startsWith("invoker fn#7")), "o caso de comparação chamou o invocador");
    assert.deepEqual(outcome(invoker(names, values, body)), want, JSON.stringify(c));
    assert.throws(() => invoker(names, values, body)("um só"), /expected 2 args/);
  }
});

test("o build para se a biblioteca mudar um trecho trocado ou trouxer uma fonte nova", () => {
  const plugin = engineAssets();
  plugin.transform("const x = 1", "/x/node_modules/@excalidraw/excalidraw/dist/prod/a.js");
  const errors = [];
  const context = { error: (m) => errors.push(m) };
  plugin.configResolved({ command: "serve" });
  plugin.buildEnd.call(context);
  assert.equal(errors.length, 0, "o servidor de desenvolvimento não confere o total");
  plugin.configResolved({ command: "build" });
  plugin.buildEnd.call(context);
  assert.match(errors[0], /nenhuma troca de fonts, cdn, colors, frame, arrow, scene, element, eyedropper, text/);
  assert.throws(() => rewrite('"./fonts/Nova/Nova-Regular.woff2"'), /família de fonte desconhecida: Nova/);
});

for (const [name, openIn, sampleIn, expected] of [
  ["no escuro não abre", "dark", "dark", { opened: false, saved: "#ffffff", cancelled: false }],
  ["aberto no claro, com o tema trocado para o escuro, não grava e fecha", "light", "dark", { opened: true, saved: "#ffffff", cancelled: true }],
  ["no claro abre e grava a amostra", "light", "light", { opened: true, saved: "#ddedff", cancelled: false }],
]) {
  for (const gesture of ["drag", "pick"]) {
    test(`conta-gotas ${name} (${gesture === "drag" ? "arrastando" : "clique"})`, () => {
      // O trecho tem a forma do da biblioteca.
      const { code, found } = rewrite(`
        field(app, "openEyeDropper", ({type}) => { open = true });
        const drag = (color) => { props.onChange(kind, color, props.selectedElements, {}) };
        const pick = (color, event) => { props.onSelect(color, event); };
      `);
      assert.equal(found.eyedropper, 3);
      let theme = openIn;
      const element = { backgroundColor: "#ffffff" };
      const res = new Function("globalThis", "element", "setTheme", "gesture", "sample", `
        let open = false, cancelled = false;
        const app = {}, field = (o, k, v) => (o[k] = v), kind = "elementBackground";
        const write = (color) => { element.backgroundColor = color };
        const props = { selectedElements: [], onChange: (k, color) => write(color), onSelect: write, onCancel: () => { cancelled = true } };
        ${code}
        app.openEyeDropper({ type: "background" });
        setTheme();
        if (open) (gesture === "drag" ? drag : pick)(sample, {});
        return { opened: open, saved: element.backgroundColor, cancelled: cancelled && gesture === "pick" };
      `)(
        { __drawDark: { dark: () => theme === "dark" } },
        element,
        () => (theme = sampleIn),
        gesture,
        // O suave de Serviço como o canvas o pinta em cada tema.
        sampleIn === "dark" ? "#192f46" : "#ddedff",
      );
      assert.deepEqual(res, { ...expected, cancelled: expected.cancelled && gesture === "pick" });
    });
  }
}

test("o plugin só mexe na biblioteca de canvas", () => {
  assert.equal(engineAssets().transform("#6965db", "/x/src/a.ts"), null);
});

test("as fontes próprias existem nos pacotes instalados", () => {
  for (const file of Object.values(OWN_FONTS)) assert.ok(existsSync(file), file);
});

const chunk = (type, data = Buffer.alloc(0)) => {
  const head = Buffer.alloc(4);
  head.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type), data]);
  const tail = Buffer.alloc(4);
  tail.writeUInt32BE(crc32(body));
  return Buffer.concat([head, body, tail]);
};

test("o PNG exportado leva os metadados do Draw num bloco tEXt válido, antes do IEND", () => {
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const png = Buffer.concat([signature, chunk("IHDR", Buffer.alloc(13)), chunk("IEND")]);
  const expected = Buffer.concat([
    signature,
    chunk("IHDR", Buffer.alloc(13)),
    chunk("tEXt", Buffer.from(`${DRAW_MIME}\0{"type":"oute-draw","version":1}`)),
    chunk("IEND"),
  ]);
  assert.deepEqual(Buffer.from(withPngMetadata(new Uint8Array(png))), expected);
});

test("o que não é PNG volta como veio", () => {
  const other = new TextEncoder().encode("isto não é uma imagem PNG");
  assert.equal(withPngMetadata(other), other);
  const empty = new Uint8Array();
  assert.equal(withPngMetadata(empty), empty);
});

test("os nomes das fontes no SVG são os das fontes próprias, sem tocar no dado embutido", () => {
  assert.equal(renameFamilies("Excalifont, Xiaolai, Segoe UI Emoji"), "Draw Hand, Draw Hand, Segoe UI Emoji");
  assert.equal(
    renameInCss("@font-face { font-family: Nunito; src: url(data:font/woff2;base64,Virgil); }"),
    "@font-face { font-family: Inter; src: url(data:font/woff2;base64,Virgil); }",
  );
});

// Um SVG mínimo no lugar do DOM: só o que `brandSvg` usa.
const fakeSvg = (metadata) => {
  const removed = [];
  const attrs = { "font-family": "Virgil" };
  const text = { getAttribute: (k) => attrs[k], setAttribute: (k, v) => (attrs[k] = v) };
  const style = { textContent: "font-family: Excalifont;" };
  const svg = {
    childNodes: [{ nodeType: 8, remove: () => removed.push("comment") }, { nodeType: 1 }],
    querySelectorAll: (s) => (s === "style" ? [style] : [text]),
    querySelector: () => metadata,
  };
  return { svg, attrs, style, removed };
};

test("o SVG perde o comentário da biblioteca e ganha os metadados do Draw", () => {
  const attrs = {};
  const metadata = { setAttribute: (k, v) => (attrs[k] = v), textContent: "" };
  const f = fakeSvg(metadata);
  brandSvg(f.svg);
  assert.deepEqual(f.removed, ["comment"]);
  assert.equal(f.attrs["font-family"], "Draw Hand");
  assert.equal(f.style.textContent, "font-family: Draw Hand;");
  assert.equal(attrs["data-type"], DRAW_MIME);
  assert.deepEqual(JSON.parse(metadata.textContent), { type: "oute-draw", version: 1 });
  // sem o elemento de metadados, o resto é feito do mesmo jeito
  const g = fakeSvg(null);
  brandSvg(g.svg);
  assert.equal(g.attrs["font-family"], "Draw Hand");
});

const press = (key, mods = {}) => shortcutAction({ key, code: "", ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, ...mods });

test("? abre a ajuda do app e os atalhos que abririam telas da biblioteca ficam presos", () => {
  assert.equal(press("?", { shiftKey: true }), "help");
  for (const k of ["s", "g", "S", "G"]) assert.equal(press(k), "block", k);
  assert.equal(press("F", { shiftKey: true }), "block");
  assert.equal(press("p", { ctrlKey: true }), "block");
  assert.equal(press("E", { metaKey: true, shiftKey: true }), "block");
  assert.equal(press("Delete", { ctrlKey: true }), "block");
  assert.equal(press("Backspace", { metaKey: true }), "block");
  assert.equal(press("÷", { altKey: true, code: "Slash" }), "block");
});

test("os atalhos de edição e de ferramenta seguem para o motor", () => {
  for (const k of ["v", "f", "Delete", "Backspace", "e", "p"]) assert.equal(press(k), null, k);
  for (const k of ["z", "s", "g", "d", "a"]) assert.equal(press(k, { ctrlKey: true }), null, k);
  assert.equal(press("P", { ctrlKey: true, shiftKey: true }), null);
  assert.equal(press("s", { altKey: true, code: "KeyS" }), null);
});

test("Ctrl/Cmd+K abre a janela de link do app", () => {
  assert.equal(press("k", { ctrlKey: true }), "link");
  assert.equal(press("k", { metaKey: true }), "link");
  assert.equal(press("k", { ctrlKey: true, shiftKey: true }), null);
});

// Ajustes de build na biblioteca de canvas, para nada dela aparecer na interface (issue #15):
// as fontes manuscritas viram a fonte manuscrita própria, a fonte normal vira Inter, nada é
// buscado num CDN de terceiros, o roxo que ela pinta direto no canvas vira a tinta do DS e o
// quadro sem nome se chama "Slide". A ponta cheia da seta fica pequena, como no desenho do DS (#18).
// O mesmo plugin vale para o build e para o pré-empacotamento do servidor de desenvolvimento.
// Cada troca é conferida: se uma versão nova da biblioteca mudar o trecho, o build falha.
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";

const modules = fileURLToPath(new URL("./node_modules/", import.meta.url));
const lib = `${modules}@excalidraw/excalidraw/dist/prod/fonts/`;

/** Fontes próprias, servidas em `/fonts/` (nome servido → arquivo do pacote). */
export const OWN_FONTS = {
  "inter-latin-wght-normal.woff2": `${modules}@fontsource-variable/inter/files/inter-latin-wght-normal.woff2`,
  "draw-hand.woff2": `${modules}@fontsource/patrick-hand/files/patrick-hand-latin-400-normal.woff2`,
};

const HAND = ["Virgil", "Excalifont", "ComicShanns", "Lilita", "Xiaolai"];
const NORMAL = ["Nunito"];
/** Não são manuscritas e continuam vindo da biblioteca: monoespaçada e a sem serifa compatível. */
const KEPT = ["Cascadia", "Liberation"];

const FONT_URI = /\.\/fonts\/([A-Za-z]+)\/[\w.-]+\.woff2/g;
const CDN_BASE = /`https:\/\/esm\.sh\/[^;]*?\/dist\/prod\/`/g;

/** O rótulo que o canvas (e o export) mostra num quadro sem nome. */
const FRAME_NAME = /\?\s*"Frame"\s*:\s*"AI Frame"/g;

/** Roxos escritos direto no código de desenho do canvas → tons da tinta do DS. */
export const COLORS = [
  [/#6965db/gi, "#1c1917"],
  [/#5e5ad8/gi, "#1c1917"],
  [/105, ?101, ?219/g, "28, 25, 23"],
  [/134, ?131, ?226/g, "68, 64, 60"],
  [/177, ?151, ?252/g, "120, 113, 108"],
];

/** O tamanho das pontas de seta: `triangle`, a dos conectores, caía no padrão de 15 px. */
const ARROW_SIZE = /case\s*"arrow":\s*return 25;/g;

// Tema escuro (#66): os ganchos de `src/engine/dark.ts` no canvas da cena e no canvas de cada
// elemento, antes e depois de o elemento ser desenhado.
const SCENE_CANVAS = /(\w+)\.setTransform\(1,\s*0,\s*0,\s*1,\s*0,\s*0\)([,;])(\s*\1\.scale\((\w+),\s*\4\))/g;
const ELEMENT_CANVAS = /(\.filter\s*=\s*\w+[);,\s}]+)(\w+)\((\w+),\s*(\w+),\s*(\w+),\s*(\w+),\s*(\w+)\)([,;])(\s*\5\.restore\(\))/g;

// O conta-gotas lê o pixel do canvas da cena, que no escuro é a cor pintada: gravaria a cor escura no
// desenho. No escuro ele não abre; e, se já estava aberto quando o tema mudou, a amostra não é
// gravada (arrastando) e o clique o fecha. A conferência é na hora do evento: durante o render o
// DOM ainda tem o tema anterior.
const EYEDROPPER_OPEN = /("openEyeDropper",\s*\(\{[^}]*\}\)\s*=>\s*\{)/g;
const EYEDROPPER_DRAG = /(\w+)\.onChange\((\w+,\s*\w+,\s*\1\.selectedElements,)/g;
const EYEDROPPER_PICK = /(=>\s*\{\s*)(\w+)\.onSelect\((\w+),\s*(\w+)\)(;?\s*\})/g;

// A cola do wasm que comprime as fontes de um SVG exportado monta três funções a partir de texto
// (`new Function`), o que a política de conteúdo do app recusa: sem as trocas abaixo o SVG sairia com
// a fonte inteira em vez do recorte dos glifos usados. As três viram funções comuns, de mesmo efeito:
// a função com nome, a chamada pela tabela do wasm e o invocador de um método exportado.
const NAMED_FUNCTION = /new Function\(\s*"body",\s*`return function \$\{(\w+)\}\(\) \{\s*"use strict";\s*return body\.apply\(this, arguments\);\s*\};\s*`\s*\)\((\w+)\)/g;
const TABLE_CALL = /new Function\(\s*"dynCall",\s*"rawFunction",\s*\w+\s*\)\((\w+),\s*(\w+)\)/g;
const INVOKER = /(\w+)\.push\((\w+)\),\s*\w+\(Function,\s*\1\)\.apply\(null,\s*(\w+)\)/g;

/**
 * O invocador sem `new Function`. `names` e `values` são os nomes e os valores que a biblioteca daria
 * à função montada, e `body` é o texto que ela montaria: dele só se lê quais passos existem.
 */
export const invoker = (names, values, body) => {
  const v = Object.fromEntries(names.map((name, i) => [name, values[i]]));
  const count = names.filter((name) => /^argType\d+$/.test(name)).length;
  const method = body.includes("var thisWired = ");
  const stack = body.includes("var destructors = [];");
  const returns = body.includes("var rv = ");
  return function () {
    if (arguments.length !== count) v.throwBindingError(`function called with ${arguments.length} arguments, expected ${count} args!`);
    const destructors = stack ? [] : null;
    const wired = [v.fn];
    let thisWired;
    if (method) wired.push((thisWired = v.classParam.toWireType(destructors, this)));
    for (let i = 0; i < count; i++) wired.push(v[`argType${i}`].toWireType(destructors, arguments[i]));
    const rv = v.invoker.apply(null, wired);
    if (stack) v.runDestructors(destructors);
    else {
      if (v.thisWired_dtor) v.thisWired_dtor(thisWired);
      for (let i = 0; i < count; i++) v[`arg${i}Wired_dtor`]?.(wired[wired.length - count + i]);
    }
    if (returns) return v.retType.fromWireType(rv);
  };
};

/** Devolve o código ajustado e quantas trocas de cada tipo houve. */
export const rewrite = (code) => {
  const found = { fonts: 0, cdn: 0, colors: 0, frame: 0, arrow: 0, scene: 0, element: 0, eyedropper: 0, text: 0 };
  let out = code.replace(FONT_URI, (uri, family) => {
    if (KEPT.includes(family)) return uri;
    if (!HAND.includes(family) && !NORMAL.includes(family)) throw new Error(`família de fonte desconhecida: ${family}`);
    found.fonts++;
    return HAND.includes(family) ? "./fonts/draw-hand.woff2" : "./fonts/inter-latin-wght-normal.woff2";
  });
  out = out.replace(CDN_BASE, () => {
    found.cdn++;
    return '(window.location.origin+"/")';
  });
  out = out.replace(FRAME_NAME, () => {
    found.frame++;
    return '?"Slide":"AI Frame"';
  });
  out = out.replace(ARROW_SIZE, (size) => {
    found.arrow++;
    return `case"triangle":return 9;${size}`;
  });
  out = out.replace(SCENE_CANVAS, (_, ctx, sep, rest) => {
    found.scene++;
    return `${ctx}.setTransform(1,0,0,1,0,0)${sep}globalThis.__drawDark?.scene(${ctx})${sep}${rest}`;
  });
  out = out.replace(ELEMENT_CANVAS, (_, before, draw, el, rc, ctx, config, state, sep, rest) => {
    found.element++;
    return `${before}globalThis.__drawDark?.before(${ctx},${el},${state})${sep}${draw}(${el},${rc},${ctx},${config},${state})${sep}globalThis.__drawDark?.after(${ctx},${el},${state},${config}.imageCache.get(${el}.fileId)?.mimeType)${sep}${rest}`;
  });
  out = out.replace(EYEDROPPER_OPEN, (head) => {
    found.eyedropper++;
    return `${head}if(globalThis.__drawDark?.dark())return;`;
  });
  out = out.replace(EYEDROPPER_DRAG, (_, props, args) => {
    found.eyedropper++;
    return `(globalThis.__drawDark?.dark()?()=>{}:${props}.onChange)(${args}`;
  });
  out = out.replace(EYEDROPPER_PICK, (_, open, props, color, event, close) => {
    found.eyedropper++;
    return `${open}globalThis.__drawDark?.dark()?${props}.onCancel():${props}.onSelect(${color},${event})${close}`;
  });
  out = out.replace(NAMED_FUNCTION, (_, name, body) => {
    found.text++;
    return `({[${name}]:function(){"use strict";return ${body}.apply(this,arguments)}})[${name}]`;
  });
  out = out.replace(TABLE_CALL, (_, call, pointer) => {
    found.text++;
    return `((...args)=>${call}(${pointer},...args))`;
  });
  out = out.replace(INVOKER, (_, names, body, values) => {
    found.text++;
    return `(${invoker})(${names},${values},${body})`;
  });
  for (const [from, to] of COLORS) {
    out = out.replace(from, () => {
      found.colors++;
      return to;
    });
  }
  return { code: out, found };
};

const isLibrary = (id) => /@excalidraw\/excalidraw\/dist\/(?:dev|prod)\/[^/]+\.js$/.test(id.split("?")[0]);

const keptFonts = () =>
  Object.fromEntries(
    KEPT.flatMap((family) => readdirSync(lib + family).map((file) => [`${family}/${file}`, `${lib}${family}/${file}`])),
  );

export const engineAssets = () => {
  const total = { fonts: 0, cdn: 0, colors: 0, frame: 0, arrow: 0, scene: 0, element: 0, eyedropper: 0, text: 0 };
  let isBuild = false;
  return {
    name: "oute-draw-engine-assets",
    configResolved(config) {
      isBuild = config.command === "build";
    },
    transform(code, id) {
      if (!isLibrary(id)) return null;
      const res = rewrite(code);
      for (const k of Object.keys(total)) total[k] += res.found[k];
      return { code: res.code, map: null };
    },
    buildEnd(error) {
      // Só o build confere o total. O servidor de desenvolvimento também chama este gancho na
      // varredura e no pré-empacotamento, que não passam pela biblioteca inteira.
      if (error || !isBuild) return;
      const missing = Object.keys(total).filter((k) => total[k] === 0);
      if (missing.length) this.error(`a biblioteca de canvas mudou: nenhuma troca de ${missing.join(", ")}`);
      else if (total.text !== 3) this.error(`a biblioteca de canvas mudou: ${total.text} funções montadas a partir de texto trocadas, eram 3`);
    },
    configureServer(server) {
      const files = { ...OWN_FONTS, ...keptFonts() };
      server.middlewares.use((req, res, next) => {
        const path = (req.url ?? "").split("?")[0];
        const name = path.startsWith("/fonts/") ? path.slice("/fonts/".length) : "";
        if (!Object.hasOwn(files, name)) return next();
        res.setHeader("Content-Type", "font/woff2");
        res.end(readFileSync(files[name]));
      });
    },
    generateBundle() {
      for (const [name, file] of Object.entries({ ...OWN_FONTS, ...keptFonts() })) {
        this.emitFile({ type: "asset", fileName: `fonts/${name}`, source: readFileSync(file) });
      }
    },
  };
};

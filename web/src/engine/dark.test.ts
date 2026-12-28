// Tema escuro do desenho (#66): as cores dos papéis são as da seção 4 do design, o desenho salvo
// não muda e os ganchos do canvas só agem no escuro.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { ROLE_COLORS } from "../dsl/colors.ts";
import type { Role } from "../dsl/model.ts";
import { ROLES } from "../editor/style.ts";
import { ROLE_DARK, darkColor, darkHooks, iconColor, isCloudIcon, paintDark } from "./dark.ts";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

/** `oklch(L C h)` ou hex → hex sRGB. */
const toHex = (css: string): string => {
  if (css.startsWith("#")) return css;
  const [L, C, h] = css.match(/[\d.]+/g)!.map(Number);
  const a = C * Math.cos((h * Math.PI) / 180);
  const b = C * Math.sin((h * Math.PI) / 180);
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const linear = [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
  const srgb = linear.map((v) => (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055));
  return `#${srgb.map((v) => Math.round(Math.min(1, Math.max(0, v)) * 255).toString(16).padStart(2, "0")).join("")}`;
};

const NAMES: Record<Role, { design: string; token: string }> = {
  externo: { design: "Externo", token: "external" },
  servico: { design: "Serviço", token: "service" },
  seguranca: { design: "Segurança", token: "security" },
  dados: { design: "Dados", token: "data" },
  mensageria: { design: "Mensageria", token: "messaging" },
  destaque: { design: "Destaque (sakura)", token: "highlight" },
  pessoa: { design: "Pessoa", token: "person" },
  ia: { design: "IA", token: "ai" },
};
const roles = Object.entries(NAMES) as [Role, (typeof NAMES)[Role]][];

const table = read("../../../docs/design/draw-v1/README.md")
  .split("## 4. Papéis semânticos do conteúdo")[1]
  .split("\n## ")[0]
  .split("\n")
  .filter((line) => line.startsWith("|"))
  .map((line) => line.split("|").map((cell) => cell.trim().replaceAll("`", "")));

for (const [role, { design }] of roles) {
  test(`${role}: traço, suave e fundo de grupo pintados no escuro são os da seção 4`, () => {
    const row = table.find((cells) => cells[1] === design);
    assert.ok(row, design);
    const stroke = toHex(row[4]);
    assert.equal(darkColor(ROLE_COLORS[role].stroke), stroke);
    assert.equal(darkColor(ROLE_COLORS[role].soft), toHex(row[5]));
    // O fundo de grupo é o traço a 7% (`12` em hex): a cor vira a escura, a transparência fica.
    assert.equal(darkColor(`${ROLE_COLORS[role].stroke}12`), `${stroke}12`);
  });
}

test("os pares escuros são os `--role-*` do tema escuro em theme.css", () => {
  const css = read("../ui/theme.css").split(".dark {")[1];
  const token = (name: string) => toHex(new RegExp(`--role-${name}: ([^;]+);`).exec(css)![1]);
  for (const [role, { token: name }] of roles) {
    assert.equal(ROLE_DARK[ROLE_COLORS[role].stroke], token(name), name);
    assert.equal(ROLE_DARK[ROLE_COLORS[role].soft], token(`${name}-soft`), name);
  }
  assert.equal(Object.keys(ROLE_DARK).length, roles.length * 2);
});

test("as cores de papel do editor são as mesmas que o desenho grava", () => {
  for (const r of ROLES) assert.deepEqual([r.stroke, r.soft], [ROLE_COLORS[r.id].stroke, ROLE_COLORS[r.id].soft]);
});

test("a cor de papel é reconhecida em maiúsculas e em rgb()/rgba(), que é como o canvas devolve", () => {
  assert.equal(darkColor("#1F6CB0"), "#73b0ee");
  assert.equal(darkColor("rgb(31, 108, 176)"), "#73b0ee");
  assert.equal(darkColor("rgba(31, 108, 176, 0.5)"), "#73b0ee80");
});

test("cor que não é de papel continua com a conta do filtro", () => {
  assert.equal(darkColor("#000000"), "#ededed");
  assert.equal(darkColor("#ffffff"), "#121212");
  assert.equal(darkColor("transparent"), "transparent");
});

// ---------------------------------------------------------------- ganchos

class FakeStyles {
  #values: Record<string, string> = {};
  get fillStyle() {
    return this.#values.fill;
  }
  set fillStyle(v: string) {
    this.#values.fill = v;
  }
  get strokeStyle() {
    return this.#values.stroke;
  }
  set strokeStyle(v: string) {
    this.#values.stroke = v;
  }
}

const fake = (opts: { classes?: string[]; dark?: boolean; pixels?: number[] } = {}) => {
  const calls: unknown[][] = [];
  const ctx = Object.assign(new FakeStyles(), {
    filter: "invert(100%)",
    globalCompositeOperation: "source-over",
    canvas: {
      width: 1,
      height: 1,
      classList: { contains: (c: string) => (opts.classes ?? []).includes(c) },
      closest: () => (opts.dark ? {} : null),
    },
    fillRect(this: { fillStyle: string; globalCompositeOperation: string }, ...args: number[]) {
      calls.push(["fillRect", this.globalCompositeOperation, this.fillStyle, ...args]);
    },
    getImageData: () => ({ data: new Uint8ClampedArray(opts.pixels ?? []) }),
    putImageData: (image: { data: Uint8ClampedArray }) => void calls.push(["put", ...image.data]),
  });
  return { ctx: ctx as unknown as CanvasRenderingContext2D, calls };
};

const SOFT = "#ddedff";

test("ligado, o contexto pinta com a cor escura; desligado, com a salva", () => {
  const { ctx } = fake();
  paintDark(ctx, true);
  ctx.fillStyle = SOFT;
  ctx.strokeStyle = "#1f6cb0";
  assert.equal(ctx.fillStyle, "#192f46");
  assert.equal(ctx.strokeStyle, "#73b0ee");
  paintDark(ctx, false);
  ctx.fillStyle = SOFT;
  assert.equal(ctx.fillStyle, SOFT);
});

test("valor que não é texto (gradiente) passa sem conversão", () => {
  const { ctx } = fake();
  paintDark(ctx, true);
  const gradient = {} as CanvasGradient;
  ctx.fillStyle = gradient;
  assert.equal(ctx.fillStyle, gradient);
});

for (const [name, opts, expected] of [
  ["canvas da cena no escuro", { classes: ["static"], dark: true }, "#192f46"],
  ["canvas da cena no claro", { classes: ["static"] }, SOFT],
  ["canvas interativo no escuro (fica com o filtro CSS)", { classes: ["interactive"], dark: true }, SOFT],
] as const) {
  test(name, () => {
    const { ctx } = fake({ ...opts, classes: [...opts.classes] });
    darkHooks.scene(ctx);
    ctx.fillStyle = SOFT;
    assert.equal(ctx.fillStyle, expected);
  });
}

test("o canvas da cena que volta ao claro deixa de converter", () => {
  const opts = { classes: ["static"], dark: true };
  const { ctx } = fake(opts);
  darkHooks.scene(ctx);
  opts.dark = false;
  darkHooks.scene(ctx);
  ctx.fillStyle = SOFT;
  assert.equal(ctx.fillStyle, SOFT);
});

const rect = { type: "rectangle", width: 10, height: 10 };
const dark = { theme: "dark" };

test("antes de desenhar um elemento no escuro: cores convertidas e sem o filtro das fotos", () => {
  const { ctx } = fake();
  darkHooks.before(ctx, rect, dark);
  assert.equal(ctx.filter, "none");
  assert.equal(ctx.fillStyle, "#ededed");
  ctx.fillStyle = SOFT;
  assert.equal(ctx.fillStyle, "#192f46");
});

test("no claro os ganchos do elemento não fazem nada", () => {
  const { ctx, calls } = fake();
  darkHooks.before(ctx, rect, { theme: "light" });
  darkHooks.after(ctx, { ...rect, type: "image" }, { theme: "light" }, "image/svg+xml");
  assert.equal(ctx.filter, "invert(100%)");
  ctx.fillStyle = SOFT;
  assert.equal(ctx.fillStyle, SOFT);
  assert.deepEqual(calls, []);
});

test("o desenho não é alterado pelos ganchos: o elemento continua com as cores do papel claro", () => {
  const element = Object.freeze({ ...rect, strokeColor: "#1f6cb0", backgroundColor: SOFT });
  const { ctx } = fake();
  darkHooks.before(ctx, element, dark);
  darkHooks.after(ctx, element, dark, undefined);
  assert.deepEqual(element, { ...rect, strokeColor: "#1f6cb0", backgroundColor: SOFT });
});

test("a cor do ícone sai do id do arquivo, só em imagem de ícone", () => {
  assert.equal(iconColor({ ...rect, type: "image", fileId: "dsl-icon-si-docker-1f6cb0" }), "#1f6cb0");
  assert.equal(iconColor({ ...rect, type: "image", fileId: "abc123" }), null);
  assert.equal(iconColor({ ...rect, type: "image", fileId: null }), null);
  assert.equal(iconColor({ ...rect, fileId: "dsl-icon-box-1f6cb0" }), null);
});

test("ícone no escuro: repintado com o traço escuro do papel, só onde há desenho", () => {
  const { ctx, calls } = fake();
  const icon = { type: "image", width: 24, height: 24, fileId: "dsl-icon-box-1f6cb0" };
  darkHooks.before(ctx, icon, dark);
  darkHooks.after(ctx, icon, dark, "image/svg+xml");
  assert.deepEqual(calls, [["fillRect", "source-in", "#73b0ee", 0, 0, 24, 24]]);
  assert.equal(ctx.globalCompositeOperation, "source-over");
});

test("outra imagem vetorial no escuro: pixels com a conta do filtro, transparência intacta", () => {
  const { ctx, calls } = fake({ pixels: [0, 0, 0, 255, 255, 255, 255, 128, 9, 9, 9, 0] });
  darkHooks.after(ctx, { ...rect, type: "image", fileId: "f" }, dark, "image/svg+xml");
  assert.deepEqual(calls, [["put", 237, 237, 237, 255, 18, 18, 18, 128, 9, 9, 9, 0]]);
});

test("ícone de nuvem no escuro: o SVG oficial fica como veio, sem repintar nem inverter pixel", () => {
  for (const fileId of ["dsl-icon-cloud-aws-lambda", "dsl-icon-cloud-azure-metrics-abcdef"]) {
    const { ctx, calls } = fake({ pixels: [0, 0, 0, 255, 255, 255, 255, 128] });
    const icon = { type: "image", width: 24, height: 24, fileId };
    assert.equal(isCloudIcon(icon), true);
    assert.equal(iconColor(icon), null);
    darkHooks.after(ctx, icon, dark, "image/svg+xml");
    assert.deepEqual(calls, [], fileId);
  }
  assert.equal(isCloudIcon({ ...rect, type: "image", fileId: "dsl-icon-si-docker-1f6cb0" }), false);
  assert.equal(isCloudIcon({ ...rect, type: "image", fileId: "dsl-icon-cloud-aws-lambda" }), true);
  assert.equal(isCloudIcon({ ...rect, fileId: "dsl-icon-cloud-aws-x" }), false);
  // O ícone genérico "cloud" (Lucide) tem id `dsl-icon-cloud-<cor>` e continua sendo repintado.
  const generic = { type: "image", width: 24, height: 24, fileId: "dsl-icon-cloud-1f6cb0" };
  assert.equal(isCloudIcon(generic), false);
  assert.equal(iconColor(generic), "#1f6cb0");
  const { ctx, calls } = fake();
  darkHooks.before(ctx, generic, dark);
  darkHooks.after(ctx, generic, dark, "image/svg+xml");
  assert.deepEqual(calls, [["fillRect", "source-in", "#73b0ee", 0, 0, 24, 24]]);
});

test("foto no escuro: nenhum pixel mexido", () => {
  const { ctx, calls } = fake();
  darkHooks.after(ctx, { ...rect, type: "image", fileId: "f" }, dark, "image/png");
  assert.deepEqual(calls, []);
});

for (const [name, size, dark, pixels] of [
  ["ícone de link no escuro: desenhada a cópia escurecida", 1, true, 1],
  ["ícone de link sem tamanho no escuro: cópia sem leitura de pixels", 0, true, 0],
  ["ícone de link no claro: desenhado como está", 1, false, 0],
] as const) {
  test(name, (t) => {
    const g = globalThis as Record<string, unknown>;
    class Canvas {
      width = size;
      height = size;
      reads = 0;
      getContext() {
        return {
          canvas: this,
          drawImage: () => {},
          getImageData: () => (this.reads++, { data: new Uint8ClampedArray([255, 255, 255, 255]) }),
          putImageData: () => {},
        };
      }
    }
    const made: Canvas[] = [];
    g.HTMLCanvasElement = Canvas;
    g.document = { createElement: () => (made.push(new Canvas()), made.at(-1)) };
    t.after(() => {
      delete g.HTMLCanvasElement;
      delete g.document;
    });
    const drawn: unknown[] = [];
    const proto = Object.assign(Object.create(FakeStyles.prototype), { drawImage: (source: unknown) => void drawn.push(source) });
    class Scene extends FakeStyles {
      canvas = { classList: { contains: () => false }, closest: () => (dark ? {} : null) };
    }
    Object.setPrototypeOf(Scene.prototype, proto);
    const ctx = new Scene() as unknown as CanvasRenderingContext2D;
    darkHooks.scene(ctx);
    const icon = Object.assign(new Canvas(), { zoom: 1 });
    ctx.drawImage(icon as never, 0, 0);
    ctx.drawImage(icon as never, 0, 0);
    if (dark) {
      assert.equal(made.length, 1, "a cópia é feita uma vez");
      assert.deepEqual(drawn, [made[0], made[0]]);
      assert.equal(made[0].reads, pixels);
    } else assert.deepEqual(drawn, [icon, icon]);
  });
}

for (const on of [true, false]) {
  test(`conta-gotas: o gancho diz que o canvas do app ${on ? "está" : "não está"} no escuro`, (t) => {
    const g = globalThis as Record<string, unknown>;
    g.document = { querySelector: (s: string) => (on && s === ".engine-canvas .excalidraw.theme--dark" ? {} : null) };
    t.after(() => void delete g.document);
    assert.equal(darkHooks.dark(), on);
  });
}

// #172: no Firefox a barra de rolagem clássica sai clara mesmo com `color-scheme: dark`; o tema escuro dá a cor.
test("o tema escuro define a cor da barra de rolagem", () => {
  const css = read("../ui/theme.css");
  const dark = css.slice(css.indexOf("\n.dark {"));
  assert.match(dark.slice(0, dark.indexOf("\n}")), /scrollbar-color:/);
});

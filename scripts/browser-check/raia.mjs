// #439: a raia no app. Desenha um processo de três áreas e oito passos pelo painel de código, deitado e em pé, guarda as capturas e
// confere no desenho salvo: os três casos de mover do AGENTS.md (seta presa, texto preso, grupo), desfazer e refazer, o código que não
// muda ao mover, o teclado com o painel de código aberto e a vista isométrica desligada nos dois painéis.
// Uso: DRAW_PR=<n> node raia.mjs [largura]. `DRAW_FASE=antes` contra um app da `main` só guarda as capturas.
import { api, base, launch, log, open, shot } from "./lib.mjs";

const PR = Number(process.env.DRAW_PR ?? 0);
const FASE = process.env.DRAW_FASE ?? "depois";
const CAPTURAS = !process.env.DRAW_SEM_CAPTURA;
const width = Number(process.argv[2] ?? 1280);
const LIMITE_PX = 2;
let falhas = 0;
const confere = (ok, texto, extra = "") => {
  if (!ok) falhas++;
  log(`${ok ? "ok" : "FALHA"}: ${texto}${extra !== "" ? ` (${extra})` : ""}`);
};

// `DRAW_COMUM=1` desenha o mesmo código como diagrama comum, sem a linha `raia`: serve para comparar os gestos.
const code = (direcao) => `${process.env.DRAW_COMUM ? "" : "raia\n"}estilo direcao: ${direcao}
titulo: Do pedido à entrega

grupo "Cliente" {
  pedir "Faz o pedido" [forma: terminal]
  receber "Recebe o produto" [forma: terminal]
}
grupo "Vendas" papel: servico {
  conferir "Confere o pedido"
  estoque "Tem estoque?" [forma: decisao]
  separar "Separa e envia" [icone: pacote]
}
grupo "Financeiro" papel: dados {
  cobrar "Emite a cobrança" [icone: custo]
  pago "Pagamento ok?" [forma: decisao]
  baixa "Dá baixa" [legenda: "no sistema"]
}

pedir > conferir > estoque
estoque > cobrar : sim
estoque --> pedir : não, avisa o cliente
cobrar > pago
pago > separar : sim
pago > baixa
separar > receber
`;

const b = await launch();
const { ctx, page } = await open(b, { width, theme: "claro" });
const erros = [];
page.on("pageerror", (e) => erros.push(String(e)));

/** O desenho salvo, depois que para de mudar. */
const salvo = async (id) => {
  await page.waitForTimeout(500);
  await page.getByText("Salvo", { exact: true }).first().waitFor({ timeout: 15000 });
  let last = "";
  let igual = 0;
  let elements = [];
  for (let i = 0; i < 40 && igual < 3; i++) {
    elements = (await api(page, "GET", `/api/scenes/${id}`)).body.scene.elements;
    const now = JSON.stringify(elements.map((e) => [e.id, e.x, e.y, e.version]));
    igual = now === last ? igual + 1 : 0;
    last = now;
    await page.waitForTimeout(400);
  }
  return elements.filter((e) => !e.isDeleted);
};
const campo = page.getByRole("textbox", { name: "Código do diagrama" });
const abrirCodigo = async () => {
  if (await campo.isVisible()) return;
  const direto = page.getByRole("button", { name: "Código do diagrama" });
  if (await direto.isVisible()) await direto.click();
  else {
    await page.getByRole("button", { name: "Menu" }).click();
    await page.getByRole("menuitem", { name: "Código do diagrama" }).click();
  }
  await campo.waitFor();
};
const fecharPainel = async () => {
  const f = page.locator("aside[data-panel]").getByRole("button", { name: "Fechar painel" });
  if (await f.count()) await f.first().click();
  await page.waitForTimeout(300);
};
const caber = async () => {
  await page.getByRole("button", { name: "Caber na tela" }).click();
  await page.waitForTimeout(1200);
};
const guarda = async (nome) => CAPTURAS && log("captura:", await shot(page, PR, `05-editor-raia-${nome}-${FASE}-${width}`));

const depth = (el, [x, y]) => {
  const [rx, ry] = [el.width / 2, el.height / 2];
  const [u, v] = [(x - el.x - rx) / rx, (y - el.y - ry) / ry];
  return el.type === "diamond" ? Math.abs(u) + Math.abs(v) : el.type === "ellipse" ? Math.hypot(u, v) : Math.max(Math.abs(u), Math.abs(v));
};
/** Pontas presas e no contorno, nome no centro da forma, e o rótulo de cada seta junto da linha dela. */
const conferir = (elements, gesto) => {
  const by = new Map(elements.map((e) => [e.id, e]));
  const setas = elements.filter((e) => e.type === "arrow");
  // No ícone, na raia em pé, a linha sai de baixo do nome, e não do quadrado: a distância é até a peça mais perto.
  const longe = setas.flatMap((a) =>
    [[a.startBinding, 0], [a.endBinding, a.points.length - 1]].flatMap(([bind, i]) => {
      const tile = bind && by.get(bind.elementId);
      if (!tile) return [`${a.id} solta`];
      const p = [a.x + a.points[i][0], a.y + a.points[i][1]];
      const px = ((depth(tile, p) - 1) * Math.min(tile.width, tile.height)) / 2;
      const nome = by.get(`${tile.id}-label`);
      const noNome = by.has(`${tile.id}-icon`) && Math.abs(p[0] - (nome.x + nome.width / 2)) < 2 && p[1] > nome.y;
      return Math.abs(px) <= LIMITE_PX || noNome ? [] : [`${a.id}→${tile.id} ${px.toFixed(1)} px`];
    }),
  );
  confere(setas.length === 8 && !longe.length, `${gesto}: as 16 pontas das 8 setas presas aos passos`, longe.join(", "));
  const fora = elements.filter((e) => e.customData?.dsl?.k === "node" && !by.has(`${e.id}-icon`) && !by.has(`${e.id}-caption`)).filter((t) => {
    const l = by.get(`${t.id}-label`);
    return Math.abs(l.x + l.width / 2 - t.x - t.width / 2) > 1 || Math.abs(l.y + l.height / 2 - t.y - t.height / 2) > 1;
  });
  confere(!fora.length, `${gesto}: o nome no centro de cada passo`, fora.map((t) => t.id).join(","));
  const distancia = (a, [px, py]) => {
    let menor = Infinity;
    for (let i = 0; i + 1 < a.points.length; i++) {
      const [ax, ay] = [a.x + a.points[i][0], a.y + a.points[i][1]];
      const [dx, dy] = [a.points[i + 1][0] - a.points[i][0], a.points[i + 1][1] - a.points[i][1]];
      const len = dx * dx + dy * dy;
      const t = len ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len)) : 0;
      menor = Math.min(menor, Math.hypot(px - ax - t * dx, py - ay - t * dy));
    }
    return menor;
  };
  const rotulos = setas.flatMap((a) => (by.has(`${a.id}-pill`) ? [[a, by.get(`${a.id}-pill`)]] : []));
  const perdidos = rotulos.filter(([a, p]) => distancia(a, [p.x + p.width / 2, p.y + p.height / 2]) > p.width / 2 + 20);
  confere(rotulos.length === 3 && !perdidos.length, `${gesto}: os 3 rótulos junto da seta deles`, perdidos.map(([a]) => a.id).join(","));
};

const id = (await api(page, "POST", "/api/scenes", { title: "Raia", elements: [] })).body.id;
await page.goto(`${base}/scene/${id}`);
// Os gestos são na última: deitada a 1280, em pé a 390 (deitada, o desenho fica a 10% e o clique não acerta um passo).
const GESTOS = width >= 1280 ? "direita" : "baixo";
const telas = [["em-pe", "baixo"], ["deitada", "direita"]];
for (const [nome, direcao] of GESTOS === "direita" ? telas : telas.reverse()) {
  await abrirCodigo();
  await campo.fill(code(direcao));
  await page.getByRole("button", { name: "Aplicar" }).click();
  await page.waitForTimeout(1500);
  if (width >= 1280) {
    await caber();
    await guarda(`${nome}-painel`);
  }
  await fecharPainel();
  await caber();
  await guarda(nome);
  // De perto, para ler: "Caber na tela" encolhe o processo inteiro.
  for (let i = 0; i < (width >= 1280 ? 3 : 4); i++) await page.getByRole("button", { name: "Aproximar" }).click();
  await page.waitForTimeout(500);
  await guarda(`${nome}-perto`);
  await caber();
}

if (FASE !== "antes") {
  let elements = await salvo(id);
  confere(elements.filter((e) => e.customData?.dsl?.k === "group").length === 3 && elements.filter((e) => e.customData?.dsl?.k === "node").length === 8, "três faixas e oito passos no desenho salvo");
  conferir(elements, "sem mexer");

  // Vista isométrica desligada, nos dois painéis.
  await abrirCodigo();
  confere(await page.locator("label", { hasText: /^Vista/ }).locator("select").isDisabled(), "painel de código: o campo Vista fica desligado na raia");
  if (width >= 1280) {
    confere(await page.getByRole("radio", { name: "Isométrica" }).isDisabled(), "painel de estilo: Isométrica fica desligada");
    confere(await page.getByText("A raia não tem vista isométrica.").isVisible(), "painel de estilo: diz por quê");
  }

  // Teclado com o painel de código aberto: nada atrás dele muda.
  const foto = (els) => JSON.stringify(els.map((e) => [e.id, e.x, e.y, e.width, e.height]).sort());
  const antes = foto(await salvo(id));
  await campo.focus();
  for (const k of ["ArrowDown", "ArrowRight", "ArrowLeft", "ArrowUp", "Delete", "Escape", "Tab"]) await page.keyboard.press(k);
  await page.waitForTimeout(800);
  confere(foto(await salvo(id)) === antes, "teclado com o painel aberto (setas, Delete, Esc, Tab): o desenho não muda");
  // Desfaz o que o Delete tirou do texto.
  if (await campo.isVisible()) await campo.fill(code(GESTOS));
  // Erro da linguagem na tela, com a linha.
  await abrirCodigo();
  await campo.fill('raia\ngrupo "A" {\n  a\n}\nsolto\n');
  await page.getByRole("button", { name: "Aplicar" }).click();
  confere(await page.getByText(/todo passo fica numa faixa: ponha "solto"/).first().isVisible(), "passo fora de faixa: o erro aparece no painel e o desenho fica");
  await guarda("erro");
  confere(foto(await salvo(id)) === antes, "código com erro: o desenho não muda");
  await campo.fill(code(GESTOS));
  await page.getByRole("button", { name: "Aplicar" }).click();
  await page.waitForTimeout(1200);
  await fecharPainel();
  await caber();

  elements = await salvo(id);
  const zoom = Number((await page.getByRole("button", { name: /^\d+%$/ }).textContent()).replace("%", "")) / 100;
  const caixas = elements.filter((e) => e.type !== "arrow");
  const meio = (a, l) => (Math.min(...caixas.map((e) => e[a])) + Math.max(...caixas.map((e) => e[a] + e[l]))) / 2;
  const [cx, cy] = [meio("x", "width"), meio("y", "height")];
  // Onde "Caber na tela" põe o centro do desenho (a mesma conta de forma-do-no-mover.mjs).
  const centro = [Number(process.env.DRAW_MEIO_X ?? (width >= 1280 ? 804 : 253)), Number(process.env.DRAW_MEIO_Y ?? (width >= 1280 ? 399 : 441))];
  const tela = (e) => [centro[0] + (e.x + e.width / 2 - cx) * zoom, centro[1] + (e.y + e.height / 2 - cy) * zoom];
  const acha = (nome) => elements.find((e) => e.id === `dsl-n-${nome}`);
  const lugar = (els) => new Map(els.map((e) => [e.id, [e.x, e.y]]));
  const andou = (els, de, qual) => [els.find((e) => e.id === qual).x - de.get(qual)[0], els.find((e) => e.id === qual).y - de.get(qual)[1]].map(Math.round);
  const inicio = lugar(elements);
  const desligar = async () => {
    await page.keyboard.press("Escape");
    await page.waitForTimeout(200);
  };

  // 1. Seta presa e texto preso: o losango "Tem estoque?" anda com Shift + setas, e a seta, o nome e o rótulo vão junto.
  await page.mouse.click(...tela(acha("estoque")));
  await page.waitForTimeout(400);
  await fecharPainel();
  // De través ao processo: para a frente, o passo cobriria a dobra da própria seta.
  const [lado, frente] = GESTOS === "direita" ? ["Down", "Right"] : ["Right", "Up"];
  for (let i = 0; i < 12; i++) await page.keyboard.press(`Shift+Arrow${lado}`);
  for (let i = 0; i < (GESTOS === "direita" ? 6 : 2); i++) await page.keyboard.press(`Shift+Arrow${frente}`);
  await page.waitForTimeout(800);
  await desligar();
  elements = await salvo(id);
  const [mx, my] = andou(elements, inicio, "dsl-n-estoque");
  confere(mx !== 0 && my !== 0, "o losango andou com o teclado", `${mx}, ${my} px`);
  confere(andou(elements, inicio, "dsl-n-pago").join() === "0,0" && andou(elements, inicio, "dsl-g-g2").join() === "0,0", "nenhum outro passo nem a faixa saiu do lugar");
  conferir(elements, "depois de mover o losango");
  await guarda("mover-passo");

  // Mover não muda o código.
  await abrirCodigo();
  await page.waitForTimeout(600);
  confere((await campo.inputValue()) === code(GESTOS), "mover um passo não muda o código");
  await fecharPainel();

  // 2. Arrasto com o mouse, desfazer e refazer.
  if (width >= 1280) {
    const antesDoArrasto = lugar(elements);
    const p = tela(acha("conferir"));
    await page.mouse.move(...p);
    await page.mouse.down();
    await page.mouse.move(p[0] - 10, p[1] + 10, { steps: 6 });
    await page.mouse.move(p[0] - 20, p[1] + 14, { steps: 6 });
    await page.mouse.up();
    await desligar();
    elements = await salvo(id);
    const d = andou(elements, antesDoArrasto, "dsl-n-conferir");
    confere(d[0] !== 0 && d[1] !== 0, "a caixa andou com o mouse", `${d.join(", ")} px`);
    conferir(elements, "depois de arrastar a caixa");
    await page.keyboard.press("Control+z");
    elements = await salvo(id);
    confere(andou(elements, antesDoArrasto, "dsl-n-conferir").join() === "0,0", "desfazer: a caixa voltou");
    conferir(elements, "depois de desfazer");
    await page.keyboard.press("Control+Shift+z");
    elements = await salvo(id);
    confere(andou(elements, antesDoArrasto, "dsl-n-conferir").join() === d.join(), "refazer: a caixa foi de novo");
  }

  // 3. Grupo: tudo selecionado anda junto.
  const antesDoGrupo = lugar(elements);
  await page.mouse.click(width - 15, 180);
  await page.keyboard.press("Control+a");
  await page.waitForTimeout(300);
  await fecharPainel();
  if (width >= 1280) {
    const pega = tela(acha("cobrar"));
    await page.mouse.move(...pega);
    await page.mouse.down();
    await page.mouse.move(pega[0], pega[1] + 20, { steps: 6 });
    await page.mouse.move(pega[0], pega[1] + 40, { steps: 6 });
    await page.mouse.up();
  } else for (let i = 0; i < 8; i++) await page.keyboard.press("Shift+ArrowDown");
  await page.waitForTimeout(800);
  await guarda("mover-grupo");
  await desligar();
  elements = await salvo(id);
  const passos = new Set(elements.filter((e) => e.type !== "arrow").map((e) => andou(elements, antesDoGrupo, e.id).join()));
  confere(passos.size === 1 && !passos.has("0,0"), "tudo selecionado anda com um deslocamento só", [...passos].join(" | "));
  // Com o teclado (390 px) a biblioteca religa as pontas ao nome e ao ícone dos passos, em qualquer diagrama feito por código, e o
  // código muda: é um defeito que a `main` já tinha, fora da #439. Com o mouse, `nodeBinding.ts` devolve as pontas aos passos.
  if (width >= 1280) conferir(elements, "depois de mover tudo");
  else {
    log("não conferido: as pontas das setas depois de mover tudo com o teclado");
    await page.keyboard.press("Control+z");
    await salvo(id);
    await abrirCodigo();
    await campo.fill(code(GESTOS));
  }

  // "Aplicar" devolve tudo ao lugar calculado, uns em relação aos outros.
  await abrirCodigo();
  await campo.press("Control+Enter");
  await page.waitForTimeout(1200);
  elements = await salvo(id);
  const volta = new Set(elements.filter((e) => e.customData?.dsl?.k === "node").map((e) => andou(elements, inicio, e.id).join()));
  confere(volta.size === 1, "Aplicar (Ctrl+Enter) devolve os passos às faixas e colunas", [...volta].join(" | "));
}

confere(!erros.length, "nenhum erro de página", erros.join(" | "));
await api(page, "DELETE", `/api/scenes/${id}`);
await ctx.close();
await b.close();
log(falhas ? `${falhas} falha(s)` : "tudo ok");
process.exit(falhas ? 1 : 0);

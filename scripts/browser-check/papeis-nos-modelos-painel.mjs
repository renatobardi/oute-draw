// #428, critério 4: o que a lista de ações ainda não tinha, num roteiro só, cada ação com o efeito conferido.
//   propriedades: cada controle do painel "Propriedades" com tudo selecionado, num desenho novo por controle, lido no
//                 desenho salvo. Link, camadas e "Comentar" também com um elemento só.
//   codigo:       cada controle do painel "Código do diagrama".
//   ia, mencao:   "Texto para diagrama" (provedor falso deste roteiro) e a menção em comentários (dois usuários de teste).
// `propriedades` e `codigo` usam DRAW_URL (app em `DRAW_AUTH_MODE=dev`). `ia` e `mencao` usam DRAW_IA_URL: um app em
// `DRAW_AUTH_MODE=proxy DRAW_SIGNUP=open OPENROUTER_API_KEY=qualquer
// DRAW_AI_VISION_MODEL=openai/gpt-6-luna DRAW_SECRET=<32 caracteres>`, com `DefaultBaseURL` (internal/ai/ai.go) trocado
// por http://127.0.0.1:47160 (`go build -overlay`), e DRAW_PSQL, o `psql` do banco dele. Dados de teste só.
// Uso: PLAYWRIGHT_CORE=… DRAW_URL=… [DRAW_IA_URL=…] [DRAW_PSQL="psql …"] [DRAW_SO=…] [DRAW_LARGURA=…] node papeis-nos-modelos-painel.mjs
import { spawnSync } from "node:child_process";
import http from "node:http";

import { FILL_STYLES, FILL_SWATCHES, STROKE_STYLES, STROKE_SWATCHES, STROKE_WIDTHS, ARROWHEADS, FONT_FAMILIES, FONT_SIZES, ROLES } from "../../web/src/editor/style.ts";
import { api, base, launch, log, open, widths } from "./lib.mjs";

const so = (process.env.DRAW_SO ?? "propriedades,codigo,ia,mencao").split(",");
const LARGURAS = process.env.DRAW_LARGURA ? [Number(process.env.DRAW_LARGURA)] : widths;
let falhas = 0;
const expect = (ok, m) => {
  log(ok ? "ok   " : "FALHA", m);
  if (!ok) falhas++;
};
const b = await launch();

const json = (v) => JSON.stringify(v);
const vivosDe = (cena) => cena.scene.elements.filter((e) => !e.isDeleted);
const ler = async (page, id) => vivosDe((await api(page, "GET", `/api/scenes/${id}`)).body);
async function ate(page, f, ms = 8000) {
  const fim = Date.now() + ms;
  for (;;) {
    const v = await f().catch(() => false);
    if (v || Date.now() > fim) return v;
    await page.waitForTimeout(250);
  }
}
const aba = async (width) => {
  const { ctx, page } = await open(b, { width, theme: "claro" });
  ctx.setDefaultTimeout(15000);
  page.on("pageerror", (e) => expect(false, `erro na página: ${e.message.slice(0, 160)}`));
  return { ctx, page };
};
async function abrirDesenho(page, id, prefixo = "") {
  await page.goto(`${base}${prefixo}/scene/${id}`);
  await page.getByRole("button", { name: "Caber na tela" }).waitFor();
  await page.waitForTimeout(500);
}
const folha = (page) => page.getByRole("complementary", { name: "Propriedades do elemento" });
const selecionarTudo = async (page, width) => {
  await page.mouse.click(width - 30, 130);
  await page.keyboard.press("Control+a");
  await folha(page).waitFor();
};
const fecharPainel = async (page) => {
  const x = page.locator("aside[data-panel]").getByRole("button", { name: "Fechar painel" });
  if (await x.count()) await x.first().click();
};
const codigoNoPainel = async (page, width) => {
  const direto = page.getByRole("button", { name: "Código do diagrama" });
  if (await direto.isVisible()) return direto.click();
  await page.getByRole("button", { name: "Menu" }).click();
  await page.getByRole("menuitem", { name: "Código do diagrama" }).click();
};

// ---------- painel "Propriedades"
const DIAGRAMA = `estilo direcao: baixo
a "Entrada"
b "Fila"
c "Saída"
a > b : envia
a > c`;
const rets = (els) => els.filter((e) => e.type === "rectangle");
const setas = (els) => els.filter((e) => e.type === "arrow");
const textos = (els) => els.filter((e) => e.type === "text");
const todos = (l, f) => l.length > 0 && l.every(f);
const id_ = (lista, rotulo) => lista.find((x) => x.label === rotulo).id ?? null;
const cor = (lista, rotulo) => lista.find((x) => x.label === rotulo).color;

/** O que o desenho salvo tem de mostrar depois do controle `nome` da seção `secao`. */
const efeito = (secao, nome) => {
  if (secao === "Papel") return (a) => todos(a.filter((e) => e.customData?.dsl?.k === "node"), (e) => e.customData?.role === ROLES.find((r) => r.label === nome).id);
  if (secao === "Traço livre") return (a) => todos([...rets(a), ...setas(a)], (e) => e.strokeColor === cor(STROKE_SWATCHES, nome));
  if (secao === "Fundo livre") return (a) => todos(rets(a), (e) => e.backgroundColor === cor(FILL_SWATCHES, nome));
  if (secao === "Preenchimento") return (a) => todos(rets(a), (e) => e.fillStyle === id_(FILL_STYLES, nome));
  if (secao === "Espessura") return (a) => todos([...rets(a), ...setas(a)], (e) => e.strokeWidth === id_(STROKE_WIDTHS, nome));
  if (secao === "Estilo do traço") return (a) => todos([...rets(a), ...setas(a)], (e) => e.strokeStyle === id_(STROKE_STYLES, nome));
  if (secao === "Bordas") return (a) => todos(rets(a), (e) => !!e.roundness === (nome === "Arredondadas"));
  const ponta = (chave) => (a) => todos(setas(a), (e) => (e[chave] ?? "none") === id_(ARROWHEADS, nome));
  if (secao === "Ponta no começo") return ponta("startArrowhead");
  if (secao === "Ponta no fim") return ponta("endArrowhead");
  if (secao === "Fonte") return (a) => todos(textos(a), (e) => e.fontFamily === id_(FONT_FAMILIES, nome));
  if (secao === "Tamanho do texto") return (a) => todos(textos(a), (e) => e.fontSize === id_(FONT_SIZES, nome));
  if (secao === "Alinhamento do texto") return (a) => todos(textos(a), (e) => e.textAlign === (/esquerda/.test(nome) ? "left" : /direita/.test(nome) ? "right" : "center"));
  if (secao === "Texto na forma") return (a) => todos(textos(a).filter((t) => rets(a).some((r) => r.id === t.containerId)), (e) => e.verticalAlign === (/topo/.test(nome) ? "top" : /base/.test(nome) ? "bottom" : "middle"));
  return null;
};
const DESCRITO = { Papel: "todos os nós com o papel", "Traço livre": "formas e setas com a cor", "Fundo livre": "formas com o fundo", Preenchimento: "formas com o preenchimento", Espessura: "formas e setas com a espessura", "Estilo do traço": "formas e setas com o traço", Bordas: "formas com as bordas", "Ponta no começo": "setas com a ponta no começo", "Ponta no fim": "setas com a ponta no fim", Fonte: "textos com a fonte", "Tamanho do texto": "textos com o tamanho", "Alinhamento do texto": "textos alinhados", "Texto na forma": "texto dentro da forma na altura pedida" };

/** Os controles do painel, na ordem da tela: seção, nome e se está desligado. */
const inventario = (page) =>
  folha(page).evaluate((aside) =>
    [...aside.querySelectorAll("button, input")].map((e, i) => ({
      i,
      secao: e.closest("section")?.querySelector("h3")?.textContent ?? "",
      nome: (e.getAttribute("aria-label") || e.textContent).trim(),
      desligado: e.disabled,
    })),
  );
const controle = (page, c) => folha(page).locator("button, input").nth(c.i);

if (so.includes("propriedades")) {
  for (const width of LARGURAS) {
    log(`\n== Propriedades ${width} px`);
    const { ctx, page } = await aba(width);
    // O modelo de partida: um diagrama por código, e três retângulos soltos (tamanhos diferentes) para alinhar.
    const novo = async (titulo, elements) => (await api(page, "POST", "/api/scenes", { title: titulo, elements })).body.id;
    const origem = await novo("Propriedades", []);
    await abrirDesenho(page, origem);
    await codigoNoPainel(page, width);
    await page.getByRole("textbox", { name: "Código do diagrama" }).fill(DIAGRAMA);
    await page.getByRole("button", { name: "Aplicar" }).click();
    await ate(page, async () => rets(await ler(page, origem)).length === 3 && setas(await ler(page, origem)).length === 2);
    const diagrama = await ler(page, origem);
    const ret = (id, x, y, w, h, extra = {}) => ({ id, type: "rectangle", x, y, width: w, height: h, angle: 0, strokeColor: "#1e1e1e", backgroundColor: "#ffffff", fillStyle: "solid", strokeWidth: 2, strokeStyle: "solid", roughness: 0, opacity: 100, groupIds: [], roundness: null, seed: 1, version: 1, versionNonce: 1, isDeleted: false, boundElements: [], updated: 1, link: null, locked: false, ...extra });
    const soltos = [ret("r1", 0, 0, 100, 60), ret("r2", 160, 110, 60, 90), ret("r3", 320, 260, 140, 50)];
    const copia = async (els) => {
      const id = await novo("Propriedades, cópia", els);
      await abrirDesenho(page, id);
      await selecionarTudo(page, width);
      return id;
    };
    await copia(diagrama);
    const lista = await inventario(page);
    log(`controles no painel com o diagrama todo selecionado: ${lista.length}`);
    expect(lista.length >= 71, `o painel tem ${lista.length} controles`);
    const clicar = async (c) => {
      const el = controle(page, c);
      if (c.nome === "Opacidade") return el.fill("40");
      await el.click();
    };

    for (const c of lista) {
      const rotulo = `${width} px: ${c.secao} › ${c.nome}`;
      try {
        if (c.secao === "Alinhar" || c.secao === "Distribuir") {
          const id = await copia(soltos);
          const alvo = (await inventario(page)).find((x) => x.nome === c.nome);
          await clicar(alvo);
          const confere = (a) => {
            const r = rets(a);
            const min = (f) => Math.min(...r.map(f));
            const max = (f) => Math.max(...r.map(f));
            const igual = (f) => max(f) - min(f) <= 2;
            const vaos = (p, t) => [...r].sort((x, y) => x[p] - y[p]).slice(1).map((e, i, s) => e[p] - [...r].sort((x, y) => x[p] - y[p])[i][p] - [...r].sort((x, y) => x[p] - y[p])[i][t]);
            const gaps = (p, t) => Math.abs(vaos(p, t)[0] - vaos(p, t)[1]) <= 2;
            return {
              "Alinhar à esquerda": () => igual((e) => e.x),
              "Centralizar na horizontal": () => igual((e) => e.x + e.width / 2),
              "Alinhar à direita": () => igual((e) => e.x + e.width),
              "Alinhar no topo": () => igual((e) => e.y),
              "Centralizar na vertical": () => igual((e) => e.y + e.height / 2),
              "Alinhar na base": () => igual((e) => e.y + e.height),
              "Distribuir na horizontal": () => gaps("x", "width"),
              "Distribuir na vertical": () => gaps("y", "height"),
            }[c.nome]();
          };
          expect(await ate(page, async () => confere(await ler(page, id))), `${rotulo}: três retângulos soltos ficam ${c.secao === "Alinhar" ? "alinhados" : "com vãos iguais"}`);
          continue;
        }
        if (c.secao === "Camadas") continue; // com um elemento só, abaixo: com tudo selecionado a ordem não tem como mudar
        const id = await copia(diagrama);
        const antes = await ler(page, id);
        if (c.nome === "Link") {
          expect(c.desligado, `${rotulo}: desligado com mais de um elemento selecionado`);
          continue;
        }
        if (c.desligado && !["Agrupar", "Desagrupar"].includes(c.nome)) {
          expect(false, `${rotulo}: desligado sem motivo conhecido`);
          continue;
        }
        const quer = efeito(c.secao, c.nome);
        if (quer) {
          // Se o desenho já está como o controle deixaria, outro controle da seção o tira de lá antes.
          if (quer(antes)) {
            for (const outro of lista.filter((x) => x.secao === c.secao && x.i !== c.i)) {
              await clicar(outro);
              if (await ate(page, async () => !quer(await ler(page, id)), 3000)) break;
            }
            expect(!quer(await ler(page, id)), `${rotulo}: o desenho parte de outro valor`);
          }
          await clicar(c);
          expect(await ate(page, async () => quer(await ler(page, id))), `${rotulo}: ${DESCRITO[c.secao]}`);
          continue;
        }
        const grupos = (els) => new Set(els.flatMap((e) => e.groupIds)).size;
        if (c.nome === "Opacidade") {
          await clicar(c);
          expect(await ate(page, async () => todos(await ler(page, id), (e) => e.opacity === 40)), `${rotulo}: tudo com opacidade 40`);
        } else if (c.nome === "Agrupar") {
          await clicar(c);
          expect(await ate(page, async () => { const a = await ler(page, id); return a[0].groupIds.length > 0 && a.every((e) => e.groupIds.includes(a[0].groupIds.at(-1))); }), `${rotulo}: tudo entra num grupo só`);
        } else if (c.nome === "Desagrupar") {
          if (c.desligado) await clicar(lista.find((x) => x.nome === "Agrupar"));
          await ate(page, async () => grupos(await ler(page, id)) > 0);
          const n = grupos(await ler(page, id));
          await clicar(c);
          expect(await ate(page, async () => grupos(await ler(page, id)) < n), `${rotulo}: sai um nível de grupo (de ${n} grupos)`);
        } else if (c.nome === "Travar") {
          await clicar(c);
          expect(await ate(page, async () => todos(await ler(page, id), (e) => e.locked)), `${rotulo}: tudo travado`);
          // Travar pode esvaziar a seleção: a folha volta com Ctrl+A ou o botão já diz "Destravar".
          const destravar = folha(page).getByRole("button", { name: "Destravar" });
          if (!(await destravar.count())) await selecionarTudo(page, width);
          await destravar.click();
          const solto = await ate(page, async () => todos(await ler(page, id), (e) => !e.locked), 20000);
          expect(solto, `${width} px: ${c.secao} › Destravar: tudo destravado (${(await ler(page, id)).filter((e) => e.locked).length} travados no desenho salvo)`);
        } else if (c.nome.startsWith("Inverter")) {
          const [p, t] = c.nome.endsWith("horizontal") ? ["x", "width"] : ["y", "height"];
          const centros = (els) => rets(els).sort((x, y) => x.id.localeCompare(y.id)).map((e) => e[p] + e[t] / 2);
          const c0 = centros(antes);
          await clicar(c);
          expect(await ate(page, async () => { const c1 = centros(await ler(page, id)); const s = c0[0] + c1[0]; return Math.abs(c1[0] - c0[0]) + Math.abs(c1[2] - c0[2]) > 10 && c0.every((v, i) => Math.abs(v + c1[i] - s) <= 4); }), `${rotulo}: as formas ficam espelhadas no eixo ${p}`);
        } else if (c.nome === "Duplicar") {
          await clicar(c);
          expect(await ate(page, async () => (await ler(page, id)).length === antes.length * 2), `${rotulo}: ${antes.length} elementos viram ${antes.length * 2}`);
        } else if (c.nome === "Excluir") {
          await clicar(c);
          expect(await ate(page, async () => (await ler(page, id)).length === 0), `${rotulo}: tudo apagado`);
        } else if (c.nome === "Comentar") {
          await clicar(c);
          expect(await ate(page, async () => (await controle(page, c).getAttribute("aria-pressed")) === "true"), `${rotulo}: o botão fica marcado, esperando o ponto`);
          await page.mouse.click(width - 60, 160);
          expect(await ate(page, () => page.getByPlaceholder("Escreva um comentário. @ menciona alguém").isVisible()), `${rotulo}: o clique no desenho abre o campo do comentário`);
        } else {
          expect(false, `${rotulo}: controle sem conferência`);
        }
      } catch (e) {
        expect(false, `${rotulo}: ${e.message.split("\n")[0].slice(0, 160)}`);
      }
    }

    // Um elemento só: camadas e link.
    const sobre = [ret("baixo", 0, 0, 200, 140, { backgroundColor: "#ffc9c9" }), ret("meio", 40, 30, 200, 140, { backgroundColor: "#b2f2bb" }), ret("cima", 80, 60, 200, 140, { backgroundColor: "#a5d8ff" })];
    const id = await novo("Camadas", sobre);
    await abrirDesenho(page, id);
    await page.getByRole("button", { name: "Caber na tela" }).click();
    await page.waitForTimeout(700);
    // O ponto comum aos três retângulos: o centro do conjunto, onde quem está em cima é escolhido.
    const caixa = await page.locator("canvas.interactive").boundingBox();
    await page.mouse.click(caixa.x + caixa.width / 2, caixa.y + caixa.height / 2);
    await folha(page).waitFor();
    const ordem = async () => (await ler(page, id)).map((e) => e.id).join(" ");
    expect((await folha(page).innerText()).includes("1 elemento"), `${width} px: clique no ponto comum seleciona um retângulo`);
    for (const [nome, quer] of [["Enviar para trás", "baixo cima meio"], ["Trazer para frente", "baixo meio cima"], ["Enviar para o fundo", "cima baixo meio"], ["Trazer para o topo", "baixo meio cima"]]) {
      await folha(page).getByRole("button", { name: nome }).click();
      expect(await ate(page, async () => (await ordem()) === quer), `${width} px: Camadas › ${nome}: ordem ${await ordem()}`);
    }
    const link = async () => (await ler(page, id)).find((e) => e.id === "cima").link ?? null;
    const dlg = page.locator("dialog[open]");
    const abrirLink = async () => {
      await folha(page).getByRole("button", { name: "Link" }).click();
      await dlg.waitFor();
    };
    await abrirLink();
    await dlg.getByRole("textbox", { name: "Endereço" }).fill("javascript:alert(1)");
    await dlg.getByRole("button", { name: "Salvar" }).click();
    expect((await dlg.count()) === 1 && (await link()) === null, `${width} px: Organizar › Link: endereço javascript: recusado`);
    await dlg.getByRole("button", { name: "Cancelar" }).click();
    expect((await dlg.count()) === 0 && (await link()) === null, `${width} px: Organizar › Link › Cancelar fecha sem link`);
    await abrirLink();
    await dlg.getByRole("textbox", { name: "Endereço" }).fill("https://example.com");
    await dlg.getByRole("button", { name: "Salvar" }).click();
    expect(await ate(page, async () => /^https:\/\/example\.com\/?$/.test(await link())), `${width} px: Organizar › Link › Salvar grava o endereço`);
    await abrirLink();
    await dlg.getByRole("button", { name: "Remover link" }).click();
    expect(await ate(page, async () => (await link()) === null), `${width} px: Organizar › Link › Remover link tira`);
    await ctx.close();
  }
}

// ---------- painel "Código do diagrama"
if (so.includes("codigo")) {
  for (const width of LARGURAS) {
    log(`\n== Código do diagrama ${width} px`);
    const { ctx, page } = await aba(width);
    const id = (await api(page, "POST", "/api/scenes", { title: "Código", elements: [] })).body.id;
    await abrirDesenho(page, id);
    await codigoNoPainel(page, width);
    const painel = page.locator("aside[data-panel]");
    const campo = painel.getByRole("textbox", { name: "Código do diagrama" });
    const nos = async () => Object.fromEntries(rets(await ler(page, id)).map((e) => [e.id.replace("dsl-n-", ""), e]));
    const P = (m) => `${width} px: Código › ${m}`;
    await campo.fill('a "A"\nb "B"\na > b');
    await painel.getByRole("button", { name: "Aplicar" }).click();
    expect(await ate(page, async () => Object.keys(await nos()).length === 2), P("escrever e Aplicar desenha dois nós"));
    const direcao = painel.getByRole("combobox", { name: /Direção/ });
    for (const [rotulo, ok] of [["Para baixo", (n) => n.b.y > n.a.y + 20], ["Para a esquerda", (n) => n.b.x < n.a.x - 20], ["Para cima", (n) => n.b.y < n.a.y - 20], ["Para a direita", (n) => n.b.x > n.a.x + 20]]) {
      await direcao.selectOption({ label: rotulo });
      expect(await ate(page, async () => ok(await nos())), P(`Direção › ${rotulo}: o segundo nó passa para esse lado`));
    }
    const vista = painel.getByRole("combobox", { name: /Vista/ });
    const tipos = async () => json((await ler(page, id)).map((e) => e.type).sort());
    const plano = await tipos();
    await vista.selectOption({ label: "Isométrica" });
    expect(await ate(page, async () => (await tipos()) !== plano && /isom/i.test(await campo.inputValue())), P("Vista › Isométrica: o desenho vira isométrico e o código diz"));
    await vista.selectOption({ label: "Plana" });
    expect(await ate(page, async () => (await tipos()) === plano), P("Vista › Plana volta às peças de antes"));
    await campo.fill('a "A"\nb "B"\nc "C"\na > b');
    await campo.press("Control+Enter");
    expect(await ate(page, async () => Object.keys(await nos()).length === 3), P("Ctrl+Enter aplica"));
    await campo.fill('a "A"\nb >');
    await painel.getByRole("button", { name: "Aplicar" }).click();
    const erro = painel.getByRole("alert").getByRole("button").first();
    await erro.waitFor();
    const dito = (await erro.innerText()).trim();
    await erro.click();
    expect(await campo.evaluate((e) => document.activeElement === e), P(`erro "${dito}": o clique leva o cursor ao campo`));
    expect(Object.keys(await nos()).length === 3, P("código com erro não muda o desenho"));
    // Campo com edição não aplicada e o desenho mudado à mão: aparece "Usar o do desenho".
    await campo.fill('a "Rascunho"');
    await page.mouse.click(width - 30, 130);
    await page.keyboard.press("Control+a");
    await page.keyboard.press("Delete");
    const usar = painel.getByRole("button", { name: "Usar o do desenho" });
    await usar.waitFor();
    await usar.click();
    expect(!(await campo.inputValue()).includes("Rascunho") && (await usar.count()) === 0, P("Usar o do desenho troca o rascunho pelo código do desenho"));
    await painel.getByRole("button", { name: "Fechar painel" }).click();
    expect((await painel.count()) === 0, P("Fechar painel fecha"));
    await ctx.close();
  }
}

// ---------- "Texto para diagrama" e menção
if (so.includes("ia") || so.includes("mencao")) {
  const url = process.env.DRAW_IA_URL;
  const GERA = '// tipo: fluxo\nestilo direcao: baixo\napi "API" [papel: servico]\nbanco "Banco" [papel: dados]\napi > banco : lê e grava';
  const EDITA = json({ ops: [{ op: "add_node", id: "cache", label: "Cache", role: "dados" }, { op: "add_edge", from: "api", to: "cache" }] });
  const falso = http.createServer((q, r) => {
    let corpo = "";
    q.on("data", (d) => (corpo += d)).on("end", () => {
      const { model, messages } = JSON.parse(corpo);
      const texto = json(messages[0].content).includes("You edit one diagram") ? EDITA : GERA;
      r.setHeader("Content-Type", "application/json");
      r.end(json({ id: "r1", model, choices: [{ message: { role: "assistant", content: texto }, finish_reason: "stop" }], usage: { prompt_tokens: 100, completion_tokens: 50, cost: 0.001 } }));
    });
  });
  await new Promise((ok) => falso.listen(47160, "127.0.0.1", ok));

  const T = Date.now().toString(36);
  const ana = `ana-${T}@exemplo.test`;
  const bia = `bia-${T}@exemplo.test`;
  const slug = `ia-${T}`;
  const chama = async (quem, method, path, body) => {
    const r = await fetch(url + path, { method, headers: { "X-Forwarded-Email": quem, "X-Forwarded-Preferred-Username": quem.split("-")[0], "Content-Type": "application/json", Accept: "application/json" }, body: body && json(body) });
    const t = await r.text();
    if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${t.slice(0, 200)}`);
    return t ? JSON.parse(t) : null;
  };
  await chama(ana, "GET", "/api/me");
  await chama(ana, "POST", "/api/workspaces", { name: "Time de teste", slug });
  const W = `/api/w/${slug}`;
  await chama(ana, "PUT", `${W}/ai/enabled`, { enabled: true });
  const sql = spawnSync(`${process.env.DRAW_PSQL} -v ON_ERROR_STOP=1`, { shell: true, encoding: "utf8", input: `SELECT set_config('app.cross_workspace', 'on', false);\nUPDATE workspace_ai_balances SET balance_micro = 10000000 WHERE workspace_id = (SELECT id FROM workspaces WHERE slug = '${slug}');` });
  if (sql.status) throw new Error(sql.stderr);
  const convite = await chama(ana, "POST", `${W}/invites`, { email: bia, role: "editor" });
  await chama(bia, "GET", "/api/me");
  await chama(bia, "POST", "/api/invites/accept", { token: json(convite).match(/convite#([^"\\]+)/)[1] });

  for (const width of LARGURAS) {
    const novaCena = async () => (await chama(ana, "POST", `${W}/scenes`, { title: "IA e menção", elements: [] })).id;
    const vivos = async (id) => vivosDe(await chama(ana, "GET", `${W}/scenes/${id}`));
    const ctx = await b.newContext({ viewport: { width, height: width < 500 ? 844 : 800 }, extraHTTPHeaders: { "X-Forwarded-Email": ana, "X-Forwarded-Preferred-Username": "ana" } });
    ctx.setDefaultTimeout(15000);
    const page = await ctx.newPage();
    page.on("pageerror", (e) => expect(false, `erro na página: ${e.message.slice(0, 160)}`));
    const abre = async (id) => {
      await page.goto(`${url}/w/${slug}/scene/${id}`);
      await page.getByRole("button", { name: "Caber na tela" }).waitFor();
      await page.waitForTimeout(800);
    };
    const dlg = page.locator("dialog[open]");
    const menu = async (nome) => {
      await page.getByRole("button", { name: "Menu" }).click();
      await page.getByRole("menuitem", { name: nome }).click();
    };

    if (so.includes("ia")) {
      log(`\n== Texto para diagrama ${width} px`);
      const P = (m) => `${width} px: IA › ${m}`;
      const id = await novaCena();
      await abre(id);
      const x = dlg.getByRole("button", { name: /^Fechar/ });
      const barra = page.getByRole("button", { name: "Texto para diagrama (IA)" });
      for (const [onde, abrir] of [["botão da barra", () => barra.first().click()], ["Menu", () => menu("Texto para diagrama (IA)")]]) {
        await abrir();
        await dlg.waitFor();
        await x.first().click();
        expect((await dlg.count()) === 0, P(`${onde} abre a janela e Fechar fecha`));
      }
      await menu("Texto para diagrama (IA)");
      await dlg.getByRole("tab", { name: "Texto para diagrama" }).click();
      await dlg.locator("textarea").fill("API que lê e grava num banco");
      const anexo = page.waitForEvent("filechooser", { timeout: 5000 });
      await dlg.getByRole("button", { name: "Anexar foto, print ou PDF" }).click();
      await (await anexo).setFiles({ name: "teste.png", mimeType: "image/png", buffer: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64") });
      expect(await ate(page, async () => (await dlg.getByText("teste.png").count()) === 1), P("Anexar foto, print ou PDF abre a escolha e mostra o arquivo"));
      await dlg.getByRole("button", { name: "Remover o anexo" }).click();
      expect((await dlg.getByText("teste.png").count()) === 0, P("Remover o anexo tira o arquivo"));
      await dlg.getByRole("button", { name: "Inserir no desenho" }).click();
      expect(await ate(page, async () => (await vivos(id)).some((e) => e.text === "Banco"), 30000), P("Texto para diagrama › Inserir no desenho desenha API e Banco"));
      await page.waitForTimeout(1500);
      await menu("Texto para diagrama (IA)");
      await dlg.getByRole("tab", { name: "Mermaid" }).click();
      await dlg.locator("textarea").fill("graph LR\n  X[Cliente] --> Y[Servidor]");
      await dlg.getByRole("button", { name: "Inserir no desenho" }).click();
      const confirma = page.locator("dialog[open]").getByRole("button", { name: /^(Substituir|Inserir|Trocar)$/ });
      if (await confirma.count()) await confirma.first().click();
      expect(await ate(page, async () => (await vivos(id)).some((e) => e.text === "Servidor"), 30000), P("Mermaid › Inserir no desenho desenha Cliente e Servidor"));
      await page.waitForTimeout(1500);
      // Editar o desenho: volta a um diagrama com "api" e "banco".
      const id2 = await novaCena();
      await abre(id2);
      await menu("Texto para diagrama (IA)");
      await dlg.getByRole("tab", { name: "Texto para diagrama" }).click();
      await dlg.locator("textarea").fill("API e banco");
      await dlg.getByRole("button", { name: "Inserir no desenho" }).click();
      await ate(page, async () => (await vivos(id2)).some((e) => e.text === "Banco"), 30000);
      await page.waitForTimeout(1500);
      for (const [fim, tem] of [["Descartar", false], ["Aplicar", true]]) {
        await menu("Texto para diagrama (IA)");
        await dlg.getByRole("tab", { name: "Editar o desenho" }).click();
        await dlg.locator("textarea").fill("põe um cache ligado à API");
        await dlg.getByRole("button", { name: "Pedir a edição" }).click();
        await dlg.getByRole("button", { name: fim }).click();
        await page.waitForTimeout(2000);
        expect((await vivos(id2)).some((e) => e.text === "Cache") === tem, P(`Editar o desenho › Pedir a edição e ${fim}: ${tem ? "o nó Cache entra" : "o desenho não muda"}`));
        if (await dlg.count()) await x.first().click();
      }
      // Depois de inserir, o painel de código pode já estar aberto: o botão dele alterna.
      if (!(await page.getByRole("button", { name: "Pedir à IA" }).isVisible())) await codigoNoPainel(page, width);
      await page.getByRole("button", { name: "Pedir à IA" }).click();
      expect(await ate(page, async () => (await dlg.count()) === 1), P("Código do diagrama › Pedir à IA abre a janela"));
      await x.first().click();
    }

    if (so.includes("mencao")) {
      log(`\n== Menção ${width} px`);
      const P = (m) => `${width} px: Comentários › menção: ${m}`;
      const id = await novaCena();
      await abre(id);
      const comentarios = async () => { const r = await chama(ana, "GET", `${W}/scenes/${id}/comments`); return r.comments ?? r; };
      const direto = page.getByRole("button", { name: "Comentários" });
      if (await direto.isVisible()) await direto.click();
      else await menu("Comentários");
      await page.getByRole("button", { name: "Novo comentário" }).click();
      await page.mouse.click(width < 500 ? 200 : 500, 250);
      const campo = page.getByPlaceholder("Escreva um comentário. @ menciona alguém");
      await campo.pressSequentially("Veja @b");
      const lista = page.getByRole("listbox", { name: "Pessoas para mencionar" });
      await lista.waitFor();
      const nomes = (await lista.getByRole("option").allInnerTexts()).map((t) => t.replace(/\s+/g, " ").trim());
      await campo.press("Escape");
      expect((await lista.count()) === 0 && (await campo.isVisible()), P(`lista (${nomes.join(", ")}) abre ao digitar @ e Esc fecha só a lista`));
      await campo.fill("");
      await campo.pressSequentially("Veja @b");
      await campo.press("ArrowDown");
      await campo.press("ArrowUp");
      await campo.press("Enter");
      expect((await campo.inputValue()).startsWith("Veja @bia"), P(`setas e Enter escolhem: "${await campo.inputValue()}"`));
      await page.getByRole("button", { name: "Comentar", exact: true }).click();
      expect(await ate(page, async () => (await comentarios()).some((c) => c.mentions?.length === 1)), P("Comentar grava o comentário com a pessoa mencionada"));
      const resposta = page.getByPlaceholder("Responder. @ menciona alguém");
      await resposta.pressSequentially("de novo @b");
      await lista.getByRole("option").first().click();
      await resposta.locator("xpath=..").getByRole("button", { name: "Responder", exact: true }).click();
      expect(await ate(page, async () => (await comentarios()).filter((c) => c.mentions?.length === 1).length === 2), P("clicar na pessoa na lista, numa resposta, também grava a menção"));
    }
    await ctx.close();
  }
  falso.close();
}

await b.close();
log(falhas ? `\n${falhas} falha(s)` : "\ntudo ok");
process.exit(falhas ? 1 : 0);

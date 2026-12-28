// #440: a tabela no app. Desenha cinco entidades com relações e uma tabela simples pelo painel de código, guarda as capturas e confere no
// desenho salvo o que é da tabela: mover uma entidade com relações presas (os campos vão junto e as pontas seguem na borda), tudo
// selecionado, editar um campo com duplo clique, trocar a ponta no painel, e o que cada gesto faz no código.
// Uso: DRAW_PR=<n> node tabela.mjs [largura]. `DRAW_FASE=antes` contra um app da `main` só guarda as capturas.
import { api, base, launch, log, open, shot } from "./lib.mjs";

const PR = Number(process.env.DRAW_PR ?? 0);
const FASE = process.env.DRAW_FASE ?? "depois";
const width = Number(process.argv[2] ?? 1280);
const largo = width >= 1280;
let falhas = 0;
const confere = (ok, texto, extra = "") => {
  if (!ok) falhas++;
  log(`${ok ? "ok" : "FALHA"}: ${texto}${extra !== "" ? ` (${extra})` : ""}`);
};

const MODELO = `tabela
estilo direcao: ${largo ? "direita" : "baixo"}
titulo: Modelo de dados

usuario "Usuário" { id: uuid chave; nome: texto; email: texto }
desenho "Desenho" [papel: servico] { id: uuid chave; titulo: texto; dono: uuid ref }
versao "Versão" { id: uuid chave; desenho: uuid ref; criada: data }
comentario "Comentário" { id: uuid chave; desenho: uuid ref; autor: uuid ref }
perfil "Perfil" { usuario: uuid chave ref; foto: arquivo }

usuario 1 > * desenho : cria
desenho 1 > 1..* versao : guarda
desenho 1 > 0..* comentario : recebe
usuario 1 > 0..* comentario : escreve
usuario 1 > 0..1 perfil : tem
comentario 0..1 --> * comentario : responde
`;
const RACI = `tabela
titulo: RACI do lançamento
colunas: "Atividade", "Produto", "Engenharia", "Design"
linha: "Especificar", A, R, C
linha: "Desenhar as telas", A, C, R
linha: "Construir", "", A, C
`;

const b = await launch();
const { ctx, page } = await open(b, { width, theme: "claro" });
const erros = [];
page.on("pageerror", (e) => erros.push(String(e)));
const guarda = async (nome) => PR && log("captura:", await shot(page, PR, `05-editor-tabela-${nome}-${FASE}-${width}`));

/** O desenho salvo, depois que para de mudar. */
const salvo = async (id) => {
  await page.waitForTimeout(500);
  await page.getByText("Salvo", { exact: true }).first().waitFor({ timeout: 15000 });
  let [last, igual, elements] = ["", 0, []];
  for (let i = 0; i < 40 && igual < 3; i++) {
    elements = (await api(page, "GET", `/api/scenes/${id}`)).body.scene.elements;
    const now = JSON.stringify(elements.map((e) => [e.id, e.x, e.y, e.version]));
    igual = now === last ? igual + 1 : 0;
    last = now;
    await page.waitForTimeout(300);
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
  await page.waitForTimeout(1000);
};
const aplicar = async (texto) => {
  await abrirCodigo();
  await campo.fill(texto);
  await page.getByRole("button", { name: "Aplicar" }).click();
  await page.waitForTimeout(1500);
};
const codigoAgora = async () => {
  await abrirCodigo();
  await page.waitForTimeout(600);
  const texto = await campo.inputValue();
  await fecharPainel();
  return texto;
};

/** As pontas presas e na borda das entidades, e cada campo dentro da entidade dele. */
const conferir = (elements, gesto) => {
  const by = new Map(elements.map((e) => [e.id, e]));
  const setas = elements.filter((e) => e.type === "arrow");
  const soltas = setas.flatMap((a) =>
    [[a.startBinding, 0], [a.endBinding, a.points.length - 1]].flatMap(([bind, i]) => {
      const t = by.get(bind?.elementId);
      if (t?.customData?.dsl?.k !== "node") return [`${a.id} presa a ${bind?.elementId}`];
      const [x, y] = [a.x + a.points[i][0], a.y + a.points[i][1]];
      const fora = Math.max(t.x - x, x - t.x - t.width, t.y - y, y - t.y - t.height);
      return fora >= -2 && fora <= 6 ? [] : [`${a.id}→${t.id} ${fora.toFixed(1)} px`];
    }),
  );
  // Duas relações do mesmo lado de uma entidade não chegam ao mesmo ponto.
  const pontas = setas.flatMap((a) => [a.points[0], a.points[a.points.length - 1]].map(([x, y]) => [a.x + x, a.y + y]));
  const juntas = pontas.filter((p, i) => pontas.some((q, k) => k > i && Math.hypot(p[0] - q[0], p[1] - q[1]) < 10));
  confere(!juntas.length, `${gesto}: cada ponta no lugar dela`, juntas.map((p) => p.map(Math.round)).join(" | "));
  confere(setas.length === 6 && !soltas.length, `${gesto}: as 12 pontas das 6 relações na borda das entidades`, soltas.join(", "));
  const perdidos = elements.filter((e) => ["nfield", "nkey", "nlabel"].includes(e.customData?.dsl?.k)).filter((e) => {
    const t = by.get(`dsl-n-${e.customData.dsl.id}`);
    return e.x < t.x || e.y < t.y || e.x + e.width > t.x + t.width || e.y + e.height > t.y + t.height;
  });
  confere(!perdidos.length, `${gesto}: nome, chaves e campos dentro da entidade deles`, perdidos.map((e) => e.id).join(","));
};

const id = (await api(page, "POST", "/api/scenes", { title: "Tabela", elements: [] })).body.id;
await page.goto(`${base}/scene/${id}`);
await aplicar(RACI);
if (FASE === "antes") await guarda("simples");
else {
  await fecharPainel();
  await caber();
  await guarda("simples");
  await page.waitForTimeout(300);
}
await aplicar(MODELO);
if (FASE === "antes") await guarda("entidades");
else {
  await fecharPainel();
  await caber();
  await guarda("entidades");

  let elements = await salvo(id);
  confere(elements.filter((e) => e.customData?.dsl?.k === "node").length === 5 && !elements.some((e) => e.customData?.dsl?.k === "cell"), "cinco entidades no lugar da tabela simples");
  conferir(elements, "sem mexer");

  // Onde uma coisa do desenho está na tela: medido por um clique que seleciona, com o zoom do botão.
  const zoom = Number((await page.getByRole("button", { name: /^\d+%$/ }).textContent()).replace("%", "")) / 100;
  const caixas = elements.filter((e) => e.type !== "arrow");
  const meio = (a, l) => (Math.min(...caixas.map((e) => e[a])) + Math.max(...elements.map((e) => e[a] + e[l]))) / 2;
  const [cx, cy] = [meio("x", "width"), meio("y", "height")];
  const centro = [Number(process.env.DRAW_MEIO_X ?? (largo ? 804 : 253)), Number(process.env.DRAW_MEIO_Y ?? (largo ? 399 : 441))];
  const tela = (x, y) => [centro[0] + (x - cx) * zoom, centro[1] + (y - cy) * zoom];
  const no = (e) => tela(e.x + e.width / 2, e.y + e.height / 2);
  const acha = (qual) => elements.find((e) => e.id === qual);
  const lugar = (els) => new Map(els.map((e) => [e.id, [e.x, e.y]]));
  const andou = (els, de, qual) => [0, 1].map((i) => Math.round([els.find((e) => e.id === qual).x, els.find((e) => e.id === qual).y][i] - de.get(qual)[i]));
  const desligar = async () => {
    await page.keyboard.press("Escape");
    await page.waitForTimeout(200);
  };

  /** Tira a seleção com um clique no papel vazio: no telefone, a folha Propriedades cobre o desenho. */
  const soltar = async () => {
    await page.keyboard.press("Escape");
    await fecharPainel();
    await page.mouse.click(width - 15, 180);
    await page.waitForTimeout(300);
    await fecharPainel();
  };

  // 1. Uma entidade com três relações presas: com o mouse a 1280 px, com o teclado a 390.
  const inicio = lugar(elements);
  const p = no(acha("dsl-n-desenho-label"));
  if (largo) {
    await page.mouse.move(...p);
    await page.mouse.down();
    await page.mouse.move(p[0] - 10, p[1] - 20, { steps: 6 });
    await page.mouse.move(p[0] - 20, p[1] - 60, { steps: 8 });
    await page.mouse.up();
  } else {
    await page.mouse.click(...p);
    await page.waitForTimeout(400);
    await fecharPainel();
    for (let i = 0; i < 12; i++) await page.keyboard.press("Shift+ArrowRight");
  }
  await page.waitForTimeout(600);
  await soltar();
  elements = await salvo(id);
  const d = andou(elements, inicio, "dsl-n-desenho");
  confere(d.join() !== "0,0" && andou(elements, inicio, "dsl-f-desenho-2").join() === d.join() && andou(elements, inicio, "dsl-n-usuario").join() === "0,0", "a entidade andou com os campos dela, e só ela", d.join(", "));
  conferir(elements, "depois de mover a entidade");
  await guarda("mover-entidade");
  confere((await codigoAgora()) === MODELO, "mover uma entidade não muda o código");

  // 2. Tudo selecionado: as relações religam à entidade, e não ao texto de um campo.
  const antes = lugar(elements);
  await page.mouse.click(width - 15, 180);
  await page.keyboard.press("Control+a");
  await page.waitForTimeout(300);
  await fecharPainel();
  if (largo) {
    const q = no(acha("dsl-n-usuario-label"));
    await page.mouse.move(...q);
    await page.mouse.down();
    await page.mouse.move(q[0], q[1] - 20, { steps: 6 });
    await page.mouse.move(q[0], q[1] - 40, { steps: 6 });
    await page.mouse.up();
  } else for (let i = 0; i < 6; i++) await page.keyboard.press("Shift+ArrowUp");
  await page.waitForTimeout(800);
  await soltar();
  elements = await salvo(id);
  // O rótulo acompanha a linha dele, que se ajeita por poucos pixels.
  const passos = new Set(elements.filter((e) => e.type !== "arrow" && !["epill", "elabel"].includes(e.customData?.dsl?.k)).map((e) => andou(elements, antes, e.id).join()));
  confere(passos.size === 1 && !passos.has("0,0"), "tudo selecionado anda com um deslocamento só", [...passos].join(" | "));
  conferir(elements, "depois de mover tudo");

  if (largo) {
    // 3. Duplo clique num campo edita o texto, e o código acompanha.
    await page.mouse.dblclick(...no(acha("dsl-f-usuario-1")));
    await page.waitForTimeout(500);
    await page.keyboard.press("Control+a");
    await page.keyboard.type("apelido: texto");
    await desligar();
    await desligar();
    confere((await codigoAgora()).includes("  apelido: texto\n"), "duplo clique num campo: o texto novo vai para o código");

    // 4. A ponta de uma relação, no painel Propriedades.
    elements = await salvo(id);
    const seta = acha("dsl-e-4");
    const ultimo = seta.points[seta.points.length - 1];
    await page.mouse.click(...tela(seta.x + ultimo[0] - 30, seta.y + ultimo[1]));
    await page.waitForTimeout(600);
    const fim = page.getByRole("group", { name: "Ponta no fim" }).or(page.getByRole("radiogroup", { name: "Ponta no fim" })).or(page.getByLabel("Ponta no fim"));
    await fim.first().waitFor({ timeout: 5000 });
    await fim.first().scrollIntoViewIfNeeded();
    await page.waitForTimeout(300);
    await guarda("ponta");
    await page.getByText("Um ou muitos", { exact: true }).last().click().catch(async () => fim.first().selectOption({ label: "Um ou muitos" }));
    await page.waitForTimeout(500);
    await desligar();
    const agora = await codigoAgora();
    confere(agora.includes("usuario 1 > 1..* perfil : tem\n"), "trocar a ponta no painel muda a cardinalidade no código", agora.split("\n").filter((l) => l.includes("perfil :")).join());
  }

  // 5. Teclado com o painel de código aberto: nada atrás dele muda.
  const foto = (els) => JSON.stringify(els.map((e) => [e.id, e.x, e.y, e.width, e.height]).sort());
  const parado = foto(await salvo(id));
  await abrirCodigo();
  await campo.focus();
  for (const k of ["ArrowDown", "ArrowRight", "Delete", "Escape", "Tab"]) await page.keyboard.press(k);
  await page.waitForTimeout(600);
  confere(foto(await salvo(id)) === parado, "teclado com o painel de código aberto (setas, Delete, Esc, Tab): o desenho não muda");
}

confere(!erros.length, "nenhum erro de página", erros.join(" | "));
await api(page, "DELETE", `/api/scenes/${id}`);
await ctx.close();
await b.close();
log(falhas ? `${falhas} falha(s)` : "tudo ok");
process.exit(falhas ? 1 : 0);

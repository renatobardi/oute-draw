// #565, #566 e #483: arrastar peça de um diagrama feito pelo código, com o mouse, no app. Confere no desenho salvo:
//   1. nó: a seta em cotovelo segue em ângulos retos, com a ponta na borda (também com o nó solto sobre a dobra dela) e o
//      rótulo ao lado; um Ctrl+Z volta tudo, e outra ação feita e desfeita depois não mexe no rótulo;
//   2. quadro de um grupo: leva nós, grupo de dentro e setas, já durante o arrasto; as que cruzam a borda seguem presas; um
//      Ctrl+Z volta tudo; pelas setas do teclado também;
//   3. com outra pessoa no desenho, parada ou mexendo (num nó ou no mesmo quadro), tudo vai com o quadro, e o desenho para de mudar;
//   4. a seta em cotovelo da biblioteca que cruza a borda do quadro segue presa; nó redimensionado tem as pontas na borda.
// Uso: BROWSER=chromium|webkit [DRAW_FASE=antes: só as capturas] DRAW_PR=<n> node arrastar-no-diagrama.mjs
import { api, base, engine, launch, log, open, shot } from "./lib.mjs";

const PR = Number(process.env.DRAW_PR ?? 0);
const FASE = process.env.DRAW_FASE ?? "depois";
let falhas = 0;
const confere = (ok, texto, extra = "") => {
  if (!ok) falhas++;
  log(`${ok ? "ok" : "FALHA"}: ${texto}${extra ? ` (${extra})` : ""}`);
};

const FLUXO = `pedido "Pedido" [forma: terminal, papel: externo]
aprovado "Aprovado?" [forma: decisao, papel: mensageria]
seguir "Seguir" [forma: terminal, papel: dados]
revisar "Revisar" [papel: seguranca]
pedido > aprovado
aprovado > seguir : sim
aprovado > revisar : não
`;
const GRUPO = `cliente "Cliente" [papel: externo]
grupo "Servidor" {
  api "API"
  grupo "Dados" {
    banco "Banco" [papel: dados]
    fila "Fila"
  }
}
cliente > api : pede
api > banco : lê
api > fila
`;

const salvo = async (page, id) => {
  await page.waitForTimeout(500);
  await page.getByText("Salvo", { exact: true }).first().waitFor({ timeout: 20000 }).catch(() => log("aviso: o cabeçalho não disse Salvo"));
  let last = "";
  let igual = 0;
  let elements = [];
  for (let i = 0; i < 40 && igual < 3; i++) {
    elements = (await api(page, "GET", `/api/scenes/${id}`)).body.scene.elements;
    const now = JSON.stringify(elements.map((e) => [e.id, e.version]));
    igual = now === last ? igual + 1 : 0;
    last = now;
    await page.waitForTimeout(400);
  }
  return elements.filter((e) => !e.isDeleted);
};
const de = (els, id) => els.find((e) => e.id === id);
const centro = (e) => [e.x + e.width / 2, e.y + e.height / 2];
/** O que não está no mesmo lugar nas duas cenas; vazio quando são iguais. */
const difere = (a, b) => {
  const lugar = (e) => e && JSON.stringify([e.x, e.y, e.width, e.height, e.points ?? []].flat(3).map((v) => Math.round(v * 10) / 10 + 0));
  return [...new Set([...a, ...b].map((e) => e.id))].filter((id) => lugar(de(a, id)) !== lugar(de(b, id))).map((id) => `${id}: ${lugar(de(a, id))} ≠ ${lugar(de(b, id))}`);
};
const iguais = (a, b, texto) => {
  const d = difere(a, b);
  confere(!d.length, texto, d.slice(0, 3).join("; ").slice(0, 700));
};
const andou = (de0, para) => [Math.round(para.x - de0.x), Math.round(para.y - de0.y)];
const borda = (b, [x, y]) => {
  if (!b) return Infinity; // ponta solta
  const fora = Math.hypot(Math.max(b.x - x, 0, x - b.x - b.width), Math.max(b.y - y, 0, y - b.y - b.height));
  return fora || Math.min(x - b.x, b.x + b.width - x, y - b.y, b.y + b.height - y);
};
const retas = (els, gesto) => {
  const ruins = [];
  for (const a of els.filter((e) => e.type === "arrow")) {
    const pts = a.points.map(([x, y]) => [a.x + x, a.y + y]);
    if (borda(de(els, a.startBinding?.elementId), pts[0]) > 2 || borda(de(els, a.endBinding?.elementId), pts.at(-1)) > 2) ruins.push(`${a.id}: ponta fora da borda`);
    if (pts.some((p, i) => i && Math.min(Math.abs(p[0] - pts[i - 1][0]), Math.abs(p[1] - pts[i - 1][1])) > 6.1)) ruins.push(`${a.id}: trecho inclinado`);
    const pilula = de(els, `${a.id}-pill`);
    if (pilula) {
      const [cx, cy] = centro(pilula);
      const px = Math.min(...pts.slice(1).map(([x, y], i) => {
        const [ax, ay] = pts[i];
        const t = Math.max(0, Math.min(1, ((cx - ax) * (x - ax) + (cy - ay) * (y - ay)) / ((x - ax) ** 2 + (y - ay) ** 2 || 1)));
        return Math.hypot(ax + t * (x - ax) - cx, ay + t * (y - ay) - cy);
      }));
      if (px > Math.max(pilula.width, pilula.height) / 2 + 8) ruins.push(`${a.id}: rótulo a ${px.toFixed(0)} px`);
    }
  }
  confere(!ruins.length, `${gesto}: ângulos retos, pontas na borda e rótulo ao lado`, ruins.join("; "));
};

const novo = async (page, codigo) => {
  const id = (await api(page, "POST", "/api/scenes", { title: "Arrastar no diagrama", elements: [] })).body.id;
  await page.goto(`${base}/scene/${id}`);
  const abrir = page.getByRole("button", { name: "Código do diagrama" });
  await page.locator(".engine-canvas canvas").first().waitFor();
  if (await abrir.isVisible()) await abrir.click();
  else {
    await page.getByRole("button", { name: "Menu" }).click();
    await page.getByRole("menuitem", { name: "Código do diagrama" }).click();
  }
  await page.getByRole("textbox", { name: "Código do diagrama" }).fill(codigo);
  await page.getByRole("button", { name: "Aplicar" }).click();
  await page.waitForTimeout(1500);
  const els = await salvo(page, id);
  // Reabre: o histórico começa vazio e o desenho fica no meio da tela.
  await page.reload();
  await page.waitForTimeout(1500);
  const fechar = page.getByRole("button", { name: "Fechar painel" });
  if (await fechar.count()) await fechar.first().click();
  await page.waitForTimeout(500);
  return { id, els };
};
/** Da cena para a tela: o zoom sai do rodapé, e a origem, do meio do desenho no canvas (a abertura o centraliza). */
const olho = async (page, els) => {
  const q = await page.evaluate(() => {
    const c = document.querySelector(".engine-canvas canvas.interactive").getBoundingClientRect();
    return { x: c.x, y: c.y, w: c.width, h: c.height };
  });
  const x = [], y = [];
  for (const e of els) for (const [px, py] of e.points ?? [[0, 0], [e.width, e.height]]) x.push(e.x + px), y.push(e.y + py);
  const z = Number(((await page.getByRole("button", { name: /^\d+%$|zoom.*\d+%/i }).first().textContent().catch(() => "100")) ?? "100").replace(/\D/g, "") || 100) / 100;
  const [mx, my] = [(Math.min(...x) + Math.max(...x)) / 2, (Math.min(...y) + Math.max(...y)) / 2];
  return { z, ponto: ([px, py]) => [q.x + q.w / 2 + (px - mx) * z, q.y + q.h / 2 + (py - my) * z] };
};
const arrasta = async (page, de0, para, meio) => {
  await page.mouse.move(...de0);
  await page.mouse.down();
  for (let i = 1; i <= 12; i++) {
    await page.mouse.move(de0[0] + ((para[0] - de0[0]) * i) / 12, de0[1] + ((para[1] - de0[1]) * i) / 12);
    await page.waitForTimeout(20);
  }
  if (meio) await meio();
  await page.mouse.up();
  await page.waitForTimeout(400);
};
const mod = process.platform === "darwin" ? "Meta" : "Control";
/** Tira a seleção: a barra e o painel não entram na captura. */
const solta = async (page, w) => {
  await page.keyboard.press("Escape");
  await page.mouse.click(w / 2, w < 500 ? 130 : 110);
  await page.waitForTimeout(500);
};

const b = await launch();
const erros = [];
for (const width of engine === "chromium" ? [1280, 390] : [1280]) {
  const { ctx, page } = await open(b, { width, theme: "claro" });
  page.on("pageerror", (e) => erros.push(String(e)));
  // A 390 px o desenho ocupa a largura: anda menos para o lado.
  const passo = width < 500 ? 0.35 : 1;

  let { id, els } = await novo(page, width < 500 ? `estilo direcao: baixo\n${FLUXO}` : FLUXO);
  let v = await olho(page, els);
  const no = de(els, "dsl-n-seguir");
  const [d0, d1] = [-90 * passo, 170 * passo];
  const inicio = v.ponto(centro(no));
  await arrasta(page, inicio, [inicio[0] + d0, inicio[1] + d1]);
  // O desfazer vem antes de tirar a seleção: a biblioteca conta a troca de seleção como um passo.
  const foto = async (nome) => {
    await solta(page, width);
    await shot(page, PR, `05-editor-${nome}-${FASE}-${width}`);
  };
  let agora = await salvo(page, id);
  log(`${width} px: nó andou`, andou(no, de(agora, "dsl-n-seguir")).join(), "zoom", v.z);
  if (FASE !== "antes") {
    confere(andou(no, de(agora, "dsl-n-seguir")).some(Boolean), "o nó andou");
    retas(agora, `${width} px, nó movido`);
    if (width > 500) {
      await page.keyboard.press(`${mod}+z`);
      iguais(await salvo(page, id), els, "um Ctrl+Z volta nó, seta e rótulo");
      await page.keyboard.press(`${mod}+Shift+z`);
      iguais(await salvo(page, id), agora, "refazer repõe os três");
      await foto("fluxo-no-movido");
      // Outra ação, feita e desfeita: o rótulo não volta ao lugar antigo.
      await page.keyboard.press("r");
      await arrasta(page, [700, 640], [800, 710]);
      confere((await salvo(page, id)).length === agora.length + 1, "um retângulo desenhado depois");
      await page.keyboard.press(`${mod}+z`);
      iguais(await salvo(page, id), agora, "desfazer o retângulo não mexe em mais nada");
      // O nó solto sobre a dobra da própria seta.
      const seta = de(agora, "dsl-e-1");
      const p = seta.points[Math.floor(seta.points.length / 2)];
      await arrasta(page, v.ponto(centro(de(agora, "dsl-n-seguir"))), v.ponto([seta.x + p[0], seta.y + p[1]]));
      agora = await salvo(page, id);
      retas(agora.filter((e) => e.id !== "dsl-e-1" && e.id !== "dsl-e-1-pill"), "nó sobre a dobra, as outras setas");
      const a = de(agora, "dsl-e-1");
      confere(borda(de(agora, "dsl-n-seguir"), [a.x + a.points.at(-1)[0], a.y + a.points.at(-1)[1]]) <= 2, "nó sobre a dobra: a ponta está na borda dele");
    }
  }
  if (FASE === "antes" || width < 500) await foto("fluxo-no-movido");

  ({ id, els } = await novo(page, GRUPO));
  v = await olho(page, els);
  const quadro = de(els, "dsl-g-g1");
  // Um ponto do quadro sem nada por cima: o canto de baixo, à esquerda.
  const alca = v.ponto([quadro.x + 8, quadro.y + quadro.height - 8]);
  let durante = true;
  await arrasta(page, alca, [alca[0] + 60 * passo, alca[1] + 130 * passo], async () => {
    await page.waitForTimeout(1500);
    const vivo = (await api(page, "GET", `/api/scenes/${id}`)).body.scene.elements;
    durante = andou(de(els, "dsl-n-banco"), de(vivo, "dsl-n-banco")).some(Boolean);
  });
  agora = await salvo(page, id);
  const d = andou(quadro, de(agora, "dsl-g-g1"));
  log(`${width} px: quadro andou`, d.join());
  if (FASE !== "antes") {
    confere(d.some(Boolean), "o quadro andou");
    if (width > 500) confere(durante, "os nós já vão durante o arrasto");
    const ficou = agora.filter((e) => !/cliente|dsl-e-0/.test(e.id) && andou(de(els, e.id), e).join() !== d.join()).map((e) => e.id);
    confere(!ficou.length, "tudo o que está dentro andou o mesmo tanto", ficou.join());
    confere(andou(de(els, "dsl-n-cliente"), de(agora, "dsl-n-cliente")).join() === "0,0", "o nó de fora ficou");
    retas(agora, `${width} px, quadro movido`);
    if (width > 500) {
      await page.keyboard.press(`${mod}+z`);
      iguais(await salvo(page, id), els, "um Ctrl+Z volta o quadro e tudo dentro");
      await page.keyboard.press(`${mod}+Shift+z`);
      iguais(await salvo(page, id), agora, "refazer leva de novo");
      await foto("grupo-movido");
      ({ id, els } = await novo(page, GRUPO));
      await page.mouse.click(...alca);
      for (let i = 0; i < 6; i++) await page.keyboard.press("Shift+ArrowDown");
      agora = await salvo(page, id);
      const t = andou(quadro, de(agora, "dsl-g-g1"));
      confere(t.some(Boolean) && ["dsl-n-api", "dsl-n-banco-label", "dsl-g-g2", "dsl-e-1"].every((x) => andou(de(els, x), de(agora, x)).join() === t.join()), "pelas setas do teclado também", t.join());
      retas(agora, "quadro pelo teclado");
      // As teclas só viram um passo do desfazer na ação seguinte (é da biblioteca): aqui, tirar a seleção.
      await solta(page, width);
      for (let i = 0; i < 2; i++) await page.keyboard.press(`${mod}+z`);
      agora = await salvo(page, id);
      iguais(agora, els, "Ctrl+Z desfaz o teclado");

      // Outra pessoa no desenho, em outro contexto do navegador. Primeiro parada: o quadro leva tudo do mesmo jeito.
      const { ctx: ctx2, page: outra } = await open(b, { width, theme: "claro" });
      outra.on("pageerror", (e) => erros.push(String(e)));
      await outra.goto(`${base}/scene/${id}`);
      await outra.waitForTimeout(3000);
      const w = await olho(outra, agora);
      const junto = (antes, depois, gesto) => {
        const q = andou(de(antes, "dsl-g-g1"), de(depois, "dsl-g-g1"));
        const fora = depois.filter((e) => !/cliente|dsl-e-0|mao/.test(e.id) && andou(de(antes, e.id), e).some((x, k) => Math.abs(x - q[k]) > 1)).map((e) => `${e.id} ${andou(de(antes, e.id), e)}`);
        confere(q.some(Boolean) && !fora.length, `${gesto}: tudo o que está dentro foi com o quadro`, `quadro ${q}; ${fora.join("; ")}`);
        retas(depois, gesto);
      };
      const quieto = async (gesto) => {
        const versoes = JSON.stringify(agora.map((e) => e.version));
        await page.waitForTimeout(4000);
        confere(JSON.stringify((await salvo(page, id)).map((e) => e.version)) === versoes, `${gesto}: o desenho parou de mudar`);
      };
      await arrasta(page, alca, [alca[0] + 40, alca[1] + 60]);
      agora = await salvo(page, id);
      junto(els, agora, "outra pessoa parada");
      // A outra move um nó de dentro; depois o quadro o leva de onde ficou.
      const api0 = de(agora, "dsl-n-api");
      const naOutra = w.ponto(centro(api0));
      await arrasta(outra, naOutra, [naOutra[0], naOutra[1] + 15]);
      let antes = await salvo(outra, id);
      confere(andou(api0, de(antes, "dsl-n-api"))[1] > 0, "a outra pessoa moveu um nó");
      await arrasta(page, [alca[0] + 40, alca[1] + 60], [alca[0] + 20, alca[1] + 30]);
      agora = await salvo(page, id);
      junto(antes, agora, "depois de a outra mover um nó");
      // As duas ao mesmo tempo: o quadro e o nó de fora; e o mesmo quadro.
      antes = agora;
      const c2 = w.ponto(centro(de(agora, "dsl-n-cliente")));
      await Promise.all([arrasta(page, [alca[0] + 20, alca[1] + 30], [alca[0] + 40, alca[1] + 90]), arrasta(outra, c2, [c2[0] - 20, c2[1] - 100])]);
      agora = await salvo(page, id);
      confere(andou(de(antes, "dsl-n-cliente"), de(agora, "dsl-n-cliente")).some(Boolean), "a outra pessoa moveu o nó de fora");
      junto(antes, agora, "uma no quadro e outra no nó de fora");
      await quieto("uma no quadro e outra no nó de fora");
      for (let vez = 1; vez <= 4; vez++) {
        antes = agora;
        const q = de(agora, "dsl-g-g1");
        const [m1, m2] = [v, w].map((o) => o.ponto([q.x + 8, q.y + q.height - 8]));
        const s = vez % 2 ? 1 : -1;
        await Promise.all([arrasta(page, m1, [m1[0] + 50 * s, m1[1] - 40 * s]), outra.waitForTimeout(60 * vez).then(() => arrasta(outra, m2, [m2[0] - 30 * s, m2[1] + 30 * s]))]);
        await page.waitForTimeout(1500);
        agora = await salvo(page, id);
        junto(antes, agora, `as duas no mesmo quadro, vez ${vez}`);
      }
      await quieto("as duas no mesmo quadro");
      await ctx2.close();
    }
  }
  if (FASE === "antes" || width < 500) await foto("grupo-movido");

  if (FASE !== "antes" && width > 500) {
    // Seta em cotovelo da biblioteca, feita à mão, do nó de fora a um de dentro.
    ({ els } = await novo(page, GRUPO));
    const [c, f] = [de(els, "dsl-n-cliente"), de(els, "dsl-n-fila")];
    const [x0, y0, x1, y1] = [c.x + c.width / 2, c.y + c.height + 5, f.x + f.width / 2, f.y + f.height + 5];
    const mao = {
      ...de(els, "dsl-e-0"), id: "mao", x: x0, y: y0, width: x1 - x0, height: y1 + 40 - y0, elbowed: true, fixedSegments: null, groupIds: [], customData: undefined,
      points: [[0, 0], [0, y1 + 40 - y0], [x1 - x0, y1 + 40 - y0], [x1 - x0, y1 - y0]],
      startBinding: { elementId: c.id, focus: 0, gap: 5, fixedPoint: [0.5001, 1.1] },
      endBinding: { elementId: f.id, focus: 0, gap: 5, fixedPoint: [0.5001, 1.1] },
    };
    const presas = els.map((e) => (e.id === c.id || e.id === f.id ? { ...e, boundElements: [...(e.boundElements ?? []), { id: "mao", type: "arrow" }] } : e));
    id = (await api(page, "POST", "/api/scenes", { title: "Cotovelo à mão", elements: [...presas, { ...mao, index: null }] })).body.id;
    await page.goto(`${base}/scene/${id}`);
    await page.waitForTimeout(2000);
    els = await salvo(page, id);
    v = await olho(page, els);
    const longe = (cena) => {
      const m = de(cena, "mao");
      return Math.max(...[[m.startBinding, m.points[0]], [m.endBinding, m.points.at(-1)]].map(([bind, [x, y]]) => borda(de(cena, bind?.elementId), [m.x + x, m.y + y])));
    };
    const q = de(els, "dsl-g-g1");
    const m = v.ponto([q.x + 8, q.y + q.height - 8]);
    confere(longe(els) <= 10, "a seta em cotovelo da biblioteca começa presa", `${longe(els)} px`);
    await arrasta(page, m, [m[0] + 30, m[1] + 100]);
    const fim = await salvo(page, id);
    confere(andou(q, de(fim, "dsl-g-g1")).some(Boolean) && longe(fim) <= 10, "quadro movido: a seta em cotovelo da biblioteca segue presa nas duas pontas", `${longe(fim).toFixed(1)} px`);
    retas(fim.filter((e) => e.id !== "mao"), "as do código, com a da biblioteca junto");
    await page.keyboard.press(`${mod}+z`);
    const volta = await salvo(page, id);
    iguais(volta.filter((e) => e.id !== "mao"), els.filter((e) => e.id !== "mao"), "um Ctrl+Z volta o quadro");
    confere(longe(volta) <= 10, "e a seta em cotovelo da biblioteca", `${longe(volta).toFixed(1)} px`);
    await page.keyboard.press(`${mod}+Shift+z`);
    const vai = await salvo(page, id);
    iguais(vai.filter((e) => e.id !== "mao"), fim.filter((e) => e.id !== "mao"), "refazer leva o quadro");
    confere(longe(vai) <= 10, "e a seta em cotovelo da biblioteca segue presa", `${longe(vai).toFixed(1)} px`);

    // Redimensionar um nó pelo canto de baixo, à direita: a ponta da seta sai da borda nova.
    ({ id, els } = await novo(page, 'a "A"\nb "B"\nc "C"\na > b\nb > c\n'));
    v = await olho(page, els);
    const caixa = de(els, "dsl-n-b");
    await page.mouse.click(...v.ponto([caixa.x + 12, caixa.y + 8]));
    await page.waitForTimeout(300);
    const canto = v.ponto([caixa.x + caixa.width, caixa.y + caixa.height]);
    await arrasta(page, [canto[0] + 6, canto[1] + 6], [canto[0] + 56, canto[1] + 56]);
    agora = await salvo(page, id);
    confere(de(agora, "dsl-n-b").width > caixa.width + 10, "o nó cresceu", `${Math.round(de(agora, "dsl-n-b").width - caixa.width)} px`);
    retas(agora, "nó redimensionado");
    await page.keyboard.press(`${mod}+z`);
    iguais(await salvo(page, id), els, "um Ctrl+Z desfaz o redimensionar");
  }
  await ctx.close();
}
await b.close();
confere(!erros.length, "nenhum erro de página", erros.slice(0, 3).join(" | "));
log(falhas ? `${falhas} falha(s)` : "tudo certo");
process.exit(falhas ? 1 : 0);

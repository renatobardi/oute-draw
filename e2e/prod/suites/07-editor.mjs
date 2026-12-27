// O editor: desenhar, mover, propriedades, desfazer, zoom, menu de contexto e teclado.
import { assert } from "../lib/harness.mjs";
import { EMPTY, RECT, RECT_EDGE, blank, byType, closeStartCard, drag, drawPair, header, mainMenu, near, purge, saved, startCard, tool } from "../lib/app.mjs";

const props = (page) => page.getByRole("complementary", { name: "Propriedades do elemento" });
const done = async (run, s) => {
  await purge(run, s.id);
  run.deleted(s.entry);
};

export default {
  id: "07-editor",
  title: "Editor: desenhar, alterar, mover e excluir elementos",
  tests: {
    "Cartão “Comece seu desenho” no canvas vazio: aparece com a IA ligada e fecha": async (t, run) => {
      const s = await blank(t, "E2E cartão de início", { keepStartCard: true });
      const { page } = s;
      const ai = (await run.api("GET", "/api/me")).json.features?.ai;
      if (!ai) {
        await page.waitForTimeout(1500);
        assert.equal(await startCard(page).count(), 0, "o cartão de início apareceu sem a IA ligada");
        await done(run, s);
        t.skip("A IA não está ligada neste servidor: o cartão de início não aparece.");
      }
      await t.step("o cartão aparece sobre o canvas vazio", async () => {
        await t.see(startCard(page));
        await t.shot(page, "cartão de início no canvas vazio");
      });
      await t.step("“Fechar e desenhar direto” fecha, e o canvas fica livre", async () => {
        assert.ok(await closeStartCard(page));
        await tool(page, "Retângulo").click();
        await drag(page, ...RECT);
        assert.equal((await saved(t, page, s.id)).length, 1);
      });
      await t.step("com um elemento no desenho, o cartão não volta ao recarregar", async () => {
        await page.reload();
        await t.see(page.getByRole("navigation", { name: "Ferramentas" }));
        await page.waitForTimeout(1500);
        assert.equal(await startCard(page).count(), 0);
      });
      await done(run, s);
    },
    "Desenhar com cada ferramenta, salvar e recarregar": async (t, run) => {
      const s = await blank(t, "E2E ferramentas");
      const { page } = s;
      await t.step("retângulo, losango, elipse, linha, traço livre, seta e texto", async () => {
        for (const [name, box] of [["Retângulo", [200, 200, 340, 280]], ["Losango", [420, 200, 560, 290]], ["Elipse", [640, 200, 780, 280]], ["Linha", [200, 380, 340, 440]], ["Traço livre", [420, 380, 560, 440]], ["Seta", [640, 380, 780, 440]]]) {
          await tool(page, name).click();
          await drag(page, ...box);
        }
        await tool(page, "Texto").click();
        await page.mouse.click(880, 300);
        await page.keyboard.type("E2E texto solto");
        await page.keyboard.press("Escape");
      });
      let before;
      await t.step("o servidor guarda um elemento de cada tipo", async () => {
        before = await saved(t, page, s.id);
        for (const type of ["rectangle", "diamond", "ellipse", "line", "freedraw", "arrow", "text"]) assert.equal(byType(before, type).length, 1, `esperava 1 ${type}, há ${byType(before, type).length}`);
        assert.equal(byType(before, "text")[0].text, "E2E texto solto");
        await t.shot(page, "editor com um elemento de cada ferramenta");
      });
      await t.step("recarregar mostra o mesmo desenho", async () => {
        await page.reload();
        await t.see(page.getByRole("navigation", { name: "Ferramentas" }));
        const after = await saved(t, page, s.id);
        assert.deepEqual(after.map((e) => e.id).sort(), before.map((e) => e.id).sort());
      });
      await t.step("a ferramenta volta para Seleção depois de desenhar; “Manter ferramenta ativa” segura", async () => {
        await tool(page, "Retângulo").click();
        await drag(page, 420, 600, 520, 660);
        await t.see(page.getByRole("navigation", { name: "Ferramentas" }).getByRole("button", { name: "Seleção", pressed: true }));
        const keep = page.getByRole("navigation", { name: "Ferramentas" }).getByRole("button").first();
        await keep.click();
        await tool(page, "Elipse").click();
        await drag(page, 580, 600, 680, 660);
        await drag(page, 740, 600, 840, 660);
        await keep.click();
        await tool(page, "Seleção").click();
        const after = await saved(t, page, s.id);
        assert.equal(byType(after, "ellipse").length, 3);
        assert.equal(byType(after, "rectangle").length, 2);
      });
      await done(run, s);
    },
    "Mover uma forma: a seta presa, o rótulo dela e o texto preso acompanham; o grupo anda junto": async (t, run) => {
      const s = await blank(t, "E2E mover");
      const { page } = s;
      const at = await drawPair(page);
      await t.step("texto preso ao retângulo (Enter com a forma selecionada) e rótulo na seta (dois cliques)", async () => {
        await page.mouse.click(...at.rect.edge);
        await page.keyboard.press("Enter");
        await page.keyboard.type("Caixa");
        await page.keyboard.press("Escape");
        await page.mouse.dblclick(...at.arrow.mid);
        await page.keyboard.type("liga");
        await page.keyboard.press("Escape");
        await page.mouse.click(...EMPTY);
      });
      const pick = (els) => {
        const rect = byType(els, "rectangle")[0];
        const arrow = byType(els, "arrow")[0];
        const texts = byType(els, "text");
        return { rect, ellipse: byType(els, "ellipse")[0], arrow, boxText: texts.find((x) => x.containerId === rect.id), label: texts.find((x) => x.containerId === arrow.id) };
      };
      const start = (a) => ({ x: a.x + a.points[0][0], y: a.y + a.points[0][1] });
      const end = (a) => ({ x: a.x + a.points.at(-1)[0], y: a.y + a.points.at(-1)[1] });
      let a;
      await t.step("a seta nasce presa às duas formas", async () => {
        a = pick(await saved(t, page, s.id));
        assert.equal(a.arrow.startBinding?.elementId, a.rect.id, "a seta não está presa ao retângulo");
        assert.equal(a.arrow.endBinding?.elementId, a.ellipse.id, "a seta não está presa à elipse");
        assert.ok(a.boxText, "o texto não ficou preso ao retângulo");
        assert.ok(a.label, "o rótulo não ficou preso à seta");
        await t.shot(page, "antes de mover");
      });
      await t.step("arrastar o retângulo 140 px para baixo", async () => {
        await drag(page, at.rect.edge[0], at.rect.edge[1], at.rect.edge[0], at.rect.edge[1] + 140);
        await page.mouse.click(...EMPTY);
        const b = pick(await saved(t, page, s.id));
        assert.ok(near(b.rect.y - a.rect.y, 140), `o retângulo andou ${b.rect.y - a.rect.y} px, e não 140`);
        assert.ok(near(b.boxText.y - a.boxText.y, 140), `o texto preso andou ${b.boxText.y - a.boxText.y} px, e não acompanhou o retângulo`);
        assert.equal(b.arrow.startBinding?.elementId, b.rect.id, "a seta se soltou do retângulo");
        assert.equal(b.arrow.endBinding?.elementId, b.ellipse.id, "a seta se soltou da elipse");
        assert.ok(start(b.arrow).y - start(a.arrow).y > 60, `a ponta presa da seta ficou no lugar antigo (andou ${start(b.arrow).y - start(a.arrow).y} px)`);
        assert.ok(near(end(b.arrow).y, end(a.arrow).y, 30), "a ponta presa à elipse saiu do lugar");
        const mid = { x: (start(b.arrow).x + end(b.arrow).x) / 2, y: (start(b.arrow).y + end(b.arrow).y) / 2 };
        const labelMid = { x: b.label.x + b.label.width / 2, y: b.label.y + b.label.height / 2 };
        const off = Math.round(Math.hypot(labelMid.x - mid.x, labelMid.y - mid.y));
        assert.ok(off <= 3, `no desenho salvo, o rótulo da seta está a ${off} px do meio dela depois de mover a forma`);
        a = b;
        await t.shot(page, "depois de mover o retângulo");
      });
      await t.step("agrupar tudo e arrastar: todos andam o mesmo tanto", async () => {
        await page.mouse.click(...EMPTY);
        await page.keyboard.press("ControlOrMeta+a");
        await props(page).getByRole("button", { name: "Agrupar", exact: true }).click();
        await page.mouse.click(...EMPTY);
        await drag(page, at.ellipse.edge[0], at.ellipse.edge[1], at.ellipse.edge[0] + 60, at.ellipse.edge[1] + 60);
        await page.mouse.click(...EMPTY);
        const b = pick(await saved(t, page, s.id));
        assert.ok(b.rect.groupIds.length > 0 && b.rect.groupIds[0] === b.ellipse.groupIds[0], "as formas não ficaram no mesmo grupo");
        for (const k of ["rect", "ellipse", "boxText", "label"]) {
          assert.ok(near(b[k].x - a[k].x, 60) && near(b[k].y - a[k].y, 60), `${k} andou (${b[k].x - a[k].x}, ${b[k].y - a[k].y}), e não (60, 60)`);
        }
        assert.ok(near(start(b.arrow).x - start(a.arrow).x, 60, 6) && near(start(b.arrow).y - start(a.arrow).y, 60, 6), "a seta não andou com o grupo");
        await t.shot(page, "depois de mover o grupo");
      });
      await t.step("desagrupar", async () => {
        await page.mouse.click(at.ellipse.edge[0] + 60, at.ellipse.edge[1] + 60);
        await props(page).getByRole("button", { name: "Desagrupar", exact: true }).click();
        await page.mouse.click(...EMPTY);
        const b = pick(await saved(t, page, s.id));
        assert.equal(b.rect.groupIds.length, 0);
      });
      await done(run, s);
    },
    "Redimensionar a forma: o texto preso fica dentro e a seta acompanha": async (t, run) => {
      const s = await blank(t, "E2E redimensionar");
      const { page } = s;
      const at = await drawPair(page);
      await page.mouse.click(...at.rect.edge);
      await page.keyboard.press("Enter");
      await page.keyboard.type("Caixa");
      await page.keyboard.press("Escape");
      await page.mouse.click(...EMPTY);
      const before = await saved(t, page, s.id);
      await t.step("puxar o canto de baixo à direita do retângulo", async () => {
        await page.mouse.click(...at.rect.edge);
        await drag(page, at.rect.corner[0], at.rect.corner[1], at.rect.corner[0] + 60, at.rect.corner[1] + 80);
        await page.mouse.click(...EMPTY);
      });
      const after = await saved(t, page, s.id);
      const r0 = byType(before, "rectangle")[0];
      const r1 = byType(after, "rectangle")[0];
      const text = byType(after, "text").find((x) => x.containerId === r1.id);
      const arrow = byType(after, "arrow")[0];
      assert.ok(r1.width > r0.width + 30 && r1.height > r0.height + 30, `o retângulo não cresceu: ${r0.width}×${r0.height} → ${r1.width}×${r1.height}`);
      assert.ok(text.x >= r1.x && text.x + text.width <= r1.x + r1.width && text.y >= r1.y && text.y + text.height <= r1.y + r1.height, "o texto preso ficou fora do retângulo");
      assert.equal(arrow.startBinding?.elementId, r1.id, "a seta se soltou do retângulo");
      const sx = arrow.x + arrow.points[0][0];
      assert.ok(sx >= r1.x + r1.width - 4, `a ponta da seta ficou dentro da forma que cresceu (x ${Math.round(sx)}, borda ${Math.round(r1.x + r1.width)})`);
      await t.shot(page, "depois de redimensionar");
      await done(run, s);
    },
    "Propriedades do elemento: papel, traço, bordas, duplicar, travar e excluir": async (t, run) => {
      const s = await blank(t, "E2E propriedades");
      const { page } = s;
      await tool(page, "Retângulo").click();
      await drag(page, ...RECT);
      const rect = async () => byType(await saved(t, page, s.id), "rectangle");
      const base = (await rect())[0];
      await t.step("o painel abre com a seleção", async () => {
        await t.see(props(page).getByText("1 elemento"));
        await t.shot(page, "propriedades do elemento");
      });
      await t.step("papel “Dados” troca as cores", async () => {
        await props(page).getByRole("button", { name: "Dados", exact: true }).click();
        const r = (await rect())[0];
        assert.notEqual(r.backgroundColor, base.backgroundColor);
        assert.notEqual(r.strokeColor, base.strokeColor);
      });
      for (const [group, option, key] of [["Espessura", "Grosso", "strokeWidth"], ["Estilo do traço", "Tracejado", "strokeStyle"], ["Bordas", "Retas", "roundness"], ["Preenchimento", "Hachura", "fillStyle"]]) {
        await t.step(`${group}: ${option}`, async () => {
          const was = (await rect())[0][key];
          await props(page).getByRole("radiogroup", { name: group }).getByRole("radio", { name: option, exact: true }).click();
          await t.until(async () => JSON.stringify((await rect())[0][key]) !== JSON.stringify(was), `${group} não mudou no desenho salvo`);
        });
      }
      await t.step("cor do traço e cor de fundo livres", async () => {
        await props(page).getByRole("radiogroup", { name: "Cor do traço" }).getByRole("radio", { name: "Vermelho" }).click();
        await props(page).getByRole("radiogroup", { name: "Cor de fundo" }).getByRole("radio", { name: "Amarelo" }).click();
        // As cores das amostras (web/src/dsl/colors.ts): o traço de Segurança e o fundo suave de Mensageria.
        let now;
        await t.until(async () => (now = (await rect())[0]).strokeColor === "#c13c36" && now.backgroundColor === "#fdecd1", "as cores escolhidas não chegaram ao desenho salvo");
        await t.shot(page, "elemento com as propriedades trocadas");
      });
      await t.step("duplicar cria outro retângulo igual", async () => {
        await props(page).getByRole("button", { name: "Duplicar", exact: true }).click();
        await t.until(async () => (await rect()).length === 2, "a cópia não apareceu");
      });
      await t.step("travar e “Destravar tudo”", async () => {
        await props(page).getByRole("button", { name: "Travar", exact: true }).click();
        await t.until(async () => (await rect()).some((r) => r.locked), "nada ficou travado");
        await mainMenu(page, "Destravar tudo");
        await t.until(async () => (await rect()).every((r) => !r.locked), "continua travado");
      });
      await t.step("camadas: cada botão troca a ordem dos dois retângulos", async () => {
        await page.mouse.click(...EMPTY);
        await page.mouse.click(...RECT_EDGE);
        const onTop = async () => (await rect()).at(-1).id === base.id;
        assert.equal(await onTop(), false, "o original devia começar embaixo da cópia");
        // Com dois elementos e o original embaixo, nesta ordem nenhum clique é sem efeito.
        for (const [name, top] of [["Trazer para o topo", true], ["Enviar para o fundo", false], ["Trazer para frente", true], ["Enviar para trás", false]]) {
          await props(page).getByRole("button", { name, exact: true }).click();
          await t.until(async () => (await onTop()) === top, `“${name}” não mudou a ordem no desenho salvo`);
        }
      });
      await t.step("excluir pelo painel", async () => {
        const n = (await rect()).length;
        await props(page).getByRole("button", { name: "Excluir", exact: true }).click();
        await t.until(async () => (await rect()).length === n - 1, "o elemento continua no desenho");
        await t.gone(props(page));
      });
      await done(run, s);
    },
    "Desfazer, refazer, excluir pelo teclado e zoom": async (t, run) => {
      const s = await blank(t, "E2E desfazer");
      const { page } = s;
      await tool(page, "Retângulo").click();
      await drag(page, ...RECT);
      const count = async () => (await saved(t, page, s.id)).length;
      assert.equal(await count(), 1);
      await t.step("desfazer tira o retângulo; refazer devolve", async () => {
        await page.getByRole("button", { name: "Desfazer", exact: true }).click();
        await t.until(async () => (await count()) === 0, "desfazer não tirou o elemento");
        await page.getByRole("button", { name: "Refazer", exact: true }).click();
        await t.until(async () => (await count()) === 1, "refazer não devolveu o elemento");
      });
      await t.step("Delete exclui a seleção; Ctrl+Z devolve", async () => {
        await page.mouse.click(...EMPTY);
        await page.mouse.click(...RECT_EDGE);
        await page.keyboard.press("Delete");
        await t.until(async () => (await count()) === 0, "Delete não excluiu");
        await page.keyboard.press("ControlOrMeta+z");
        await t.until(async () => (await count()) === 1, "Ctrl+Z não devolveu");
      });
      await t.step("zoom: aproximar, afastar, voltar a 100% e caber na tela", async () => {
        const zoom = page.getByRole("button", { name: /^\d+%$/ });
        assert.equal((await zoom.innerText()).trim(), "100%");
        await page.getByRole("button", { name: "Aproximar", exact: true }).click();
        await t.until(async () => parseInt(await zoom.innerText(), 10) > 100, "aproximar não mudou o zoom");
        await page.getByRole("button", { name: "Afastar", exact: true }).click();
        await page.getByRole("button", { name: "Afastar", exact: true }).click();
        await t.until(async () => parseInt(await zoom.innerText(), 10) < 100, "afastar não mudou o zoom");
        await zoom.click();
        await t.until(async () => (await zoom.innerText()).trim() === "100%", "o zoom não voltou a 100%");
        await page.getByRole("button", { name: "Caber na tela", exact: true }).click();
        await t.shot(page, "caber na tela");
      });
      await t.step("zoom e rolagem não mudam o desenho", async () => {
        assert.equal(await count(), 1);
      });
      await done(run, s);
    },
    "Menu de contexto: duplicar, camadas e excluir": async (t, run) => {
      const s = await blank(t, "E2E contexto");
      const { page } = s;
      await tool(page, "Retângulo").click();
      await drag(page, ...RECT);
      const count = async () => (await saved(t, page, s.id)).length;
      const menu = page.getByRole("menu", { name: "Ações do desenho" });
      await t.step("abre sobre a forma, com as ações", async () => {
        await page.mouse.click(...RECT_EDGE, { button: "right" });
        for (const name of [/^Copiar Ctrl/, /^Colar/, /^Duplicar/, /^Trazer para o topo/, /^Enviar para o fundo/, /^Levar para o documento/, /^Envolver em slide/, /^Copiar como PNG/, /^Copiar como SVG/, /^Excluir/]) await t.see(menu.getByRole("menuitem", { name }));
        await t.shot(page, "menu de contexto");
      });
      await t.step("Esc fecha o menu sem mexer no desenho", async () => {
        await page.keyboard.press("Escape");
        await t.gone(menu);
        assert.equal(await count(), 1);
      });
      await t.step("Duplicar", async () => {
        await page.mouse.click(...RECT_EDGE, { button: "right" });
        await menu.getByRole("menuitem", { name: /^Duplicar/ }).click();
        await t.until(async () => (await count()) === 2, "duplicar pelo menu não criou a cópia");
      });
      await t.step("Excluir", async () => {
        await page.mouse.click(...EMPTY);
        await page.mouse.click(...RECT_EDGE, { button: "right" });
        await menu.getByRole("menuitem", { name: /^Excluir/ }).click();
        await t.until(async () => (await count()) === 1, "excluir pelo menu não tirou o elemento");
      });
      await done(run, s);
    },
    "Limpar o desenho, com confirmação, e desfazer": async (t, run) => {
      const s = await blank(t, "E2E limpar");
      const { page } = s;
      await drawPair(page);
      const count = async () => (await saved(t, page, s.id)).length;
      assert.equal(await count(), 3);
      const d = page.getByRole("dialog", { name: "Limpar o desenho?" });
      await t.step("“Cancelar” não limpa", async () => {
        await mainMenu(page, "Limpar o desenho");
        await t.shot(page, "limpar o desenho");
        await d.getByRole("button", { name: "Cancelar" }).click();
        await t.gone(d);
        assert.equal(await count(), 3);
      });
      await t.step("confirmar limpa tudo", async () => {
        await mainMenu(page, "Limpar o desenho");
        await d.getByRole("button", { name: "Limpar o desenho" }).click();
        await t.until(async () => (await count()) === 0, "o desenho não ficou vazio");
      });
      await t.step("Ctrl+Z devolve os elementos", async () => {
        await page.mouse.click(...EMPTY);
        await page.keyboard.press("ControlOrMeta+z");
        await t.until(async () => (await count()) === 3, "desfazer não devolveu o desenho");
      });
      await done(run, s);
    },
    "Tema escuro do editor e editor a 390 px": async (t, run) => {
      const s = await blank(t, "E2E tema");
      const { page } = s;
      await drawPair(page);
      await saved(t, page, s.id);
      await t.step("tema escuro liga e desliga pelo cabeçalho", async () => {
        await header(page, "Tema escuro").click();
        await t.see(header(page, "Tema claro"));
        await t.shot(page, "editor escuro");
        await header(page, "Tema claro").click();
        await t.see(header(page, "Tema escuro"));
      });
      await t.step("a 390 px o editor abre com as ferramentas", async () => {
        const ctx = await run.newContext({ member: true, width: 390 });
        t.contexts = [ctx];
        const small = await t.open(`/scene/${s.id}`, { ctx });
        await t.see(small.getByRole("navigation", { name: "Ferramentas" }));
        await small.waitForTimeout(800);
        await t.shot(small, "editor a 390 px");
      });
      await done(run, s);
    },
  },
};

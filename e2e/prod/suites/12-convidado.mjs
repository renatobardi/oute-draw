// O convidado de um link, sem login: ler, editar, comentar, senha e os fins de linha (revogado, expirado, lixeira).
import { assert } from "../lib/harness.mjs";
import { blank, byType, canvasReady, content, drag, drawPair, purge, saved, tool } from "../lib/app.mjs";

const link = async (run, id, body) => {
  const r = await run.api("POST", run.w(`/api/scenes/${id}/shares`), body);
  assert.equal(r.status, 201, `criar o link respondeu ${r.status}: ${r.text.slice(0, 200)}`);
  run.secret(r.json.token);
  return r.json;
};
const revoke = (run, id, sid) => run.api("DELETE", run.w(`/api/scenes/${id}/shares/${sid}`));
const comments = async (run, id) => (await run.api("GET", run.w(`/api/scenes/${id}/comments`))).json ?? [];

export default {
  id: "12-convidado",
  title: "Convidado por link, sem login",
  tests: {
    "Link “pode ver”: o convidado lê e não escreve": async (t, run) => {
      const s = await blank(t, "E2E link de leitura");
      await drawPair(s.page);
      const before = await saved(t, s.page, s.id);
      const l = await link(run, s.id, { mode: "view" });
      const ctx = await t.guest();
      const page = await t.open(`/s/${l.token}`, { ctx, absolute: true });
      await t.step("abre em somente leitura, com o título e sem as ferramentas", async () => {
        await t.see(page.getByRole("banner").getByText("Somente leitura"));
        await t.see(page.getByRole("banner").getByText("E2E link de leitura"));
        await t.see(page.getByText("Este link permite só visualizar."));
        assert.equal(await page.getByRole("navigation", { name: "Ferramentas" }).count(), 0, "o convidado de leitura vê as ferramentas");
        assert.equal(await page.getByRole("button", { name: "Compartilhar" }).count(), 0);
        await t.shot(page, "link pode ver");
      });
      await t.step("arrastar e teclar Delete não muda o desenho", async () => {
        await drag(page, 500, 250, 500, 420);
        await page.mouse.click(500, 250);
        await page.keyboard.press("Delete");
        await page.keyboard.press("Backspace");
        await page.waitForTimeout(1500);
        const after = (await content(run, s.id)).elements.filter((e) => !e.isDeleted);
        assert.deepEqual(after.map((e) => [e.id, e.x, e.y]), before.map((e) => [e.id, e.x, e.y]));
      });
      await t.step("escrever pela API com o token de leitura é recusado", async () => {
        const put = await run.api("PUT", `/api/public/s/${l.token}/content`, { elements: [], appState: {} }, { ctx });
        assert.ok([401, 403].includes(put.status), `PUT content respondeu ${put.status}`);
        const post = await run.api("POST", `/api/public/s/${l.token}/comments`, { body: "<script>alert(1)</script>", x: 0, y: 0 }, { ctx });
        assert.ok([400, 401, 403].includes(post.status), `POST comments respondeu ${post.status}`);
        assert.equal((await comments(run, s.id)).length, 0);
        assert.equal((await content(run, s.id)).elements.filter((e) => !e.isDeleted).length, before.length);
      });
      await t.step("zoom, Documento, exportar imagem e apresentar", async () => {
        await page.getByRole("button", { name: "Aproximar" }).click();
        await page.getByRole("banner").getByRole("button", { name: "Documento" }).click();
        await t.see(page.getByRole("region", { name: "Documento do desenho" }));
        await page.getByRole("banner").getByRole("button", { name: "Desenho" }).click();
        await page.getByRole("banner").getByRole("button", { name: "Exportar imagem" }).click();
        const d = page.getByRole("dialog", { name: "Exportar imagem" });
        const [download] = await Promise.all([page.waitForEvent("download"), d.getByRole("button", { name: "Exportar", exact: true }).click()]);
        assert.match(download.suggestedFilename(), /\.png$/);
        if (await d.isVisible()) await page.keyboard.press("Escape");
        await page.getByRole("banner").getByRole("button", { name: "Apresentar em tela cheia" }).click();
        await t.see(page.getByRole("status").filter({ hasText: "Este desenho não tem slides para apresentar." }));
        await page.getByRole("button", { name: "Fechar aviso" }).click();
        await t.gone(page.getByText("Este desenho não tem slides para apresentar."));
      });
      await t.step("“Entrar no Draw” leva ao login", async () => {
        assert.equal(await page.getByRole("banner").getByRole("link", { name: "Entrar no Draw" }).getAttribute("href"), "/login");
      });
      await t.step("a 390 px", async () => {
        const small = await t.open(`/s/${l.token}`, { ctx: await t.guest({ width: 390 }), absolute: true });
        await t.see(small.getByText("Somente leitura").first());
        await small.waitForTimeout(600);
        await t.shot(small, "link pode ver a 390 px");
      });
      await t.step("revogado: a página diz que o link foi revogado", async () => {
        await revoke(run, s.id, l.id);
        await page.reload();
        await t.see(page.getByRole("heading", { level: 1, name: /Este link (foi revogado|não está disponível)/ }));
        await t.shot(page, "link revogado");
        const r = await run.api("GET", `/api/public/s/${l.token}`, undefined, { ctx });
        assert.ok(r.status >= 400, `o desenho ainda abre pelo link revogado (status ${r.status})`);
      });
      await purge(run, s.id);
      run.deleted(s.entry);
    },
    "Link “pode editar” com senha: senha errada, senha certa, desenhar e comentar": async (t, run) => {
      const s = await blank(t, "E2E link de edição");
      await drawPair(s.page);
      const before = await saved(t, s.page, s.id);
      const l = await link(run, s.id, { mode: "edit", password: "senha-do-e2e-2" });
      const ctx = await t.guest();
      const page = await t.open(`/s/${l.token}`, { ctx, absolute: true });
      await t.step("pede a senha, e sem ela a API não entrega o desenho", async () => {
        await t.see(page.getByRole("heading", { level: 1, name: "Desenho protegido" }));
        assert.ok(await page.getByRole("button", { name: "Abrir desenho" }).isDisabled());
        const r = await run.api("GET", `/api/public/s/${l.token}`, undefined, { ctx });
        assert.ok([401, 403].includes(r.status), `o desenho com senha respondeu ${r.status} sem a senha`);
        assert.ok(!/"elements"/.test(r.text), "a resposta sem senha traz o desenho");
        await t.shot(page, "link com senha");
      });
      await t.step("senha errada", async () => {
        await page.getByRole("textbox", { name: "Senha" }).fill("senha-errada-1");
        await page.getByRole("button", { name: "Abrir desenho" }).click();
        await t.see(page.getByText("Senha incorreta"));
        await t.shot(page, "link com senha errada");
      });
      const guestTool = (name) => page.getByRole("toolbar", { name: "Ferramentas" }).getByRole("button", { name, exact: true });
      await t.step("senha certa e nome do convidado", async () => {
        await page.getByRole("textbox", { name: "Senha" }).fill("senha-do-e2e-2");
        await page.getByRole("button", { name: "Abrir desenho" }).click();
        await t.see(page.getByRole("heading", { level: 1, name: "Como devemos te chamar?" }));
        assert.ok(await page.getByRole("button", { name: "Entrar", exact: true }).isDisabled(), "Entrar está ligado sem nome");
        await t.shot(page, "nome do convidado");
        await page.getByRole("textbox", { name: "Seu nome" }).fill("Convidada E2E");
        await page.getByRole("button", { name: "Entrar", exact: true }).click();
        await t.see(page.getByRole("banner").getByText("Pode editar"));
        for (const name of ["Seleção", "Mover o papel", "Retângulo", "Elipse", "Seta", "Traço livre", "Texto", "Borracha"]) await t.see(guestTool(name));
        await t.shot(page, "link pode editar");
      });
      await t.step("o convidado desenha, e o servidor guarda", async () => {
        // Escolhida assim que a barra aparece, às vezes antes de o canvas carregar: tem de valer do mesmo jeito.
        await guestTool("Retângulo").click();
        await canvasReady(t, page);
        await page.waitForTimeout(1000);
        assert.equal(await guestTool("Retângulo").getAttribute("aria-pressed"), "true", "a ferramenta escolhida antes de o canvas carregar se perdeu");
        await drag(page, 600, 520, 740, 600);
        await t.until(async () => byType((await content(run, s.id)).elements, "rectangle").filter((e) => !e.isDeleted).length === 2, "o retângulo do convidado não chegou ao servidor");
      });
      await t.step("o membro, com o desenho aberto, recebe ao vivo e salva junto", async () => {
        await tool(s.page, "Losango").click();
        await drag(s.page, 600, 600, 700, 680);
        const els = await saved(t, s.page, s.id);
        assert.equal(byType(els, "rectangle").length, 2, "o desenho do membro sobrescreveu o que o convidado fez");
        assert.equal(els.length, before.length + 2);
        await t.shot(s.page, "membro vê o que o convidado desenhou");
      });
      await t.step("comentário de convidado com marcação: entra pela API do link e aparece como texto para o membro", async () => {
        const unlock = await run.api("POST", `/api/public/s/${l.token}/unlock`, { password: "senha-do-e2e-2" }, { ctx });
        assert.equal(unlock.status, 200, `unlock respondeu ${unlock.status}`);
        run.secret(unlock.json.access);
        const headers = { "X-Share-Access": unlock.json.access, "X-Guest-Name": encodeURIComponent("Convidada <b>E2E</b>") };
        const body = "Do convidado <img src=x onerror=window.__e2e_xss=1> <script>window.__e2e_xss=1</script>";
        const post = await run.api("POST", `/api/public/s/${l.token}/comments`, { x: 500, y: 300, body, mentions: [] }, { ctx, headers });
        assert.ok([200, 201].includes(post.status), `o comentário do convidado respondeu ${post.status}: ${post.text.slice(0, 200)}`);
        const noProof = await run.api("POST", `/api/public/s/${l.token}/comments`, { x: 1, y: 1, body: "sem a senha" }, { ctx });
        assert.ok([401, 403].includes(noProof.status), `comentar sem a prova da senha respondeu ${noProof.status}`);
        assert.equal((await comments(run, s.id)).length, 1);
        await s.page.reload();
        await s.page.getByRole("banner").getByRole("button", { name: /^Comentários/ }).click();
        await t.see(s.page.getByText(/Do convidado <img/).first());
        assert.equal(await s.page.evaluate(() => window.__e2e_xss), undefined, "a marcação do convidado rodou na página do membro");
        assert.equal(await s.page.locator('img[src="x"]').count(), 0, "a marcação do convidado virou HTML");
        assert.equal(await s.page.locator("b", { hasText: /^E2E$/ }).count(), 0, "o nome do convidado virou HTML");
        await t.shot(s.page, "comentário de convidado visto pelo membro");
      });
      await t.step("o convidado não tem Compartilhar, Histórico nem chamada", async () => {
        for (const name of ["Compartilhar", "Histórico", "Chamada", "Menu"]) assert.equal(await page.getByRole("banner").getByRole("button", { name, exact: true }).count(), 0, `o convidado vê “${name}”`);
        const r = await run.api("GET", `/api/w/${run.slug}/scenes/${s.id}/shares`, undefined, { ctx });
        if (!run.cfg.local) assert.ok([401, 403, 302].includes(r.status), `a lista de links respondeu ${r.status} ao convidado`);
      });
      await t.step("desenho na lixeira: o link para de abrir", async () => {
        await run.api("DELETE", run.w(`/api/scenes/${s.id}`));
        await page.reload();
        await t.see(page.getByRole("heading", { level: 1, name: /Este link|Desenho protegido/ }));
        const r = await run.api("GET", `/api/public/s/${l.token}/info`, undefined, { ctx });
        assert.ok(r.status >= 400, `o link de um desenho na lixeira respondeu ${r.status}`);
        await t.shot(page, "link de desenho na lixeira");
      });
      await purge(run, s.id);
      run.deleted(s.entry);
    },
    "Link expirado": async (t, run) => {
      const s = await blank(t, "E2E link expirado");
      // Folga para a página abrir numa rede lenta: com 4 s, o link às vezes vencia antes de ela carregar.
      const ctx = await t.guest();
      const expiresAt = Date.now() + 15000;
      const l = await link(run, s.id, { mode: "view", expiresAt: new Date(expiresAt).toISOString() });
      const page = await t.open(`/s/${l.token}`, { ctx, absolute: true });
      await t.step("abre enquanto vale", async () => {
        await t.see(page.getByText("Somente leitura").first());
      });
      await t.step("depois da validade, diz que expirou", async () => {
        await page.waitForTimeout(Math.max(0, expiresAt - Date.now()) + 1500);
        await page.reload();
        await t.see(page.getByRole("heading", { level: 1, name: "Este link expirou" }));
        await t.shot(page, "link expirado");
        const r = await run.api("GET", `/api/public/s/${l.token}`, undefined, { ctx });
        assert.ok(r.status >= 400, `o desenho ainda abre pelo link vencido (status ${r.status})`);
      });
      await purge(run, s.id);
      run.deleted(s.entry);
    },
  },
};

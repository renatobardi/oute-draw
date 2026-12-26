// Tokens de API: criar, usar na API de agentes, ver as chamadas e revogar.
import { assert } from "../lib/harness.mjs";
import { closes, purge } from "../lib/app.mjs";

const tokens = async (run) => (await run.api("GET", run.w("/api/tokens"))).json ?? [];
const revoke = async (run, id) => {
  const r = await run.api("DELETE", run.w(`/api/tokens/${id}`));
  assert.ok([204, 200, 404].includes(r.status), `revogar o token respondeu ${r.status}`);
};

export default {
  id: "14-tokens",
  title: "Tokens de API e a API de agentes",
  tests: {
    "Ciclo de um token: criar, usar, ver as chamadas e revogar": async (t, run) => {
      const page = await t.open("/tokens");
      const anon = await t.guest();
      const v1 = (method, path, token, body) => run.api(method, path, body, { ctx: anon, headers: token ? { Authorization: `Bearer ${token}` } : {} });
      await t.see(page.getByRole("heading", { level: 1, name: "Tokens de API" }));
      await closes(t, page, () => page.getByRole("button", { name: "Novo token" }).click(), { title: "Novo token de API" });
      const create = async (name, scopes) => {
        await page.getByRole("button", { name: "Novo token" }).click();
        const d = page.getByRole("dialog", { name: "Novo token de API" });
        assert.ok(await d.getByRole("button", { name: "Criar token" }).isDisabled(), "Criar token está ligado sem nome");
        await d.getByRole("textbox", { name: "Nome" }).fill(name);
        for (const scope of scopes) await d.getByRole("checkbox", { name: new RegExp(`^${scope}`) }).check();
        await d.getByRole("combobox", { name: "Validade" }).selectOption({ label: "7 dias" });
        await d.getByRole("button", { name: "Criar token" }).click();
        const made = page.getByRole("dialog", { name: "Token criado" });
        await t.see(made.getByText("ele não aparece de novo"));
        const value = run.secret((await made.locator("code").first().innerText()).trim());
        assert.match(value, /^draw_[\w-]{20,}$/);
        const row = (await tokens(run)).find((x) => x.name === name);
        const entry = run.created("token de API", name, () => revoke(run, row.id));
        return { value, id: row.id, entry, made };
      };
      let full;
      let readOnly;
      await t.step("criar um token que lê, escreve e comenta", async () => {
        full = await create("E2E completo", ["Escrever", "Comentar"]);
        await t.shot(page, "token criado");
        await full.made.getByRole("button", { name: "Já copiei" }).click();
        await t.gone(full.made);
        await t.see(page.getByRole("row").filter({ hasText: "E2E completo" }).first().getByText("ativo"));
        assert.equal(await page.getByText(full.value).count(), 0, "o token inteiro continua na tela depois de fechar");
      });
      await t.step("criar um token só de leitura", async () => {
        readOnly = await create("E2E leitura", []);
        await readOnly.made.getByRole("button", { name: "Já copiei" }).click();
      });
      let sceneId;
      await t.step("a API de agentes responde ao token completo", async () => {
        const me = await v1("GET", "/api/v1/me", full.value);
        assert.equal(me.status, 200, `GET /api/v1/me respondeu ${me.status}`);
        assert.equal(me.json.token.name, "E2E completo");
        const made = await v1("POST", "/api/v1/scenes", full.value, { title: "E2E pela API", code: 'a "Alfa"\nb "Beta"\na > b : usa' });
        assert.ok([200, 201].includes(made.status), `POST /api/v1/scenes respondeu ${made.status}: ${made.text.slice(0, 200)}`);
        sceneId = made.json.id;
        run.created("desenho", "E2E pela API", () => purge(run, sceneId));
        const list = await v1("GET", "/api/v1/scenes", full.value);
        assert.ok(JSON.stringify(list.json).includes(sceneId), "o desenho criado pela API não está na lista da API");
        const one = await v1("GET", `/api/v1/scenes/${sceneId}`, full.value);
        assert.equal(one.status, 200);
        assert.match(JSON.stringify(one.json), /Alfa/);
        const put = await v1("PUT", `/api/v1/scenes/${sceneId}/code`, full.value, { code: 'a "Alfa"\nb "Beta"\nc "Gama"\na > b : usa\nb > c : chama' });
        assert.ok(put.status < 300, `PUT code respondeu ${put.status}: ${put.text.slice(0, 200)}`);
        const svg = await v1("GET", `/api/v1/scenes/${sceneId}/export?format=svg`, full.value);
        assert.equal(svg.status, 200, `export respondeu ${svg.status}`);
        assert.match(svg.text, /<svg[\s>]/);
        const comment = await v1("POST", `/api/v1/scenes/${sceneId}/comments`, full.value, { body: "Comentário pela API", x: 10, y: 10 });
        assert.ok(comment.status < 300, `POST comments respondeu ${comment.status}: ${comment.text.slice(0, 200)}`);
        const openapi = await v1("GET", "/api/v1/openapi.json", full.value);
        assert.equal(openapi.status, 200);
      });
      await t.step("o desenho criado pela API aparece no app", async () => {
        const list = await t.open();
        await t.see(list.getByRole("main").getByRole("link", { name: "E2E pela API", exact: true }));
      });
      await t.step("o token de leitura lê e não escreve", async () => {
        assert.equal((await v1("GET", "/api/v1/scenes", readOnly.value)).status, 200);
        const w = await v1("POST", "/api/v1/scenes", readOnly.value, { title: "E2E não devia existir" });
        assert.equal(w.status, 403, `o token de leitura criou um desenho (status ${w.status})`);
        const c = await v1("POST", `/api/v1/scenes/${sceneId}/comments`, readOnly.value, { body: "não devia", x: 1, y: 1 });
        assert.equal(c.status, 403, `o token de leitura comentou (status ${c.status})`);
      });
      await t.step("sem token, ou com token inventado, a API recusa", async () => {
        for (const token of ["", "draw_este-token-nao-existe-0000000000000000000"]) {
          const r = await v1("GET", "/api/v1/scenes", token);
          assert.ok(run.cfg.local && !token ? true : [401, 403, 302].includes(r.status), `GET /api/v1/scenes respondeu ${r.status} ${token ? "a um token inventado" : "sem token"}`);
          assert.ok(!r.text.includes("E2E pela API"), "a API entregou dados sem um token válido");
        }
      });
      await t.step("a página mostra o uso do token e as chamadas", async () => {
        await page.reload();
        const row = page.getByRole("row").filter({ hasText: "E2E completo" }).first();
        await t.see(page.getByRole("row").filter({ hasText: "POST /api/v1/scenes" }).first());
        await t.until(async () => !/nunca/.test(await row.innerText()), "o último uso do token continua “nunca”");
        const calls = (await run.api("GET", run.w("/api/tokens/calls"))).json ?? [];
        assert.ok(calls.length >= 5, `o servidor registrou só ${calls.length} chamadas`);
        await t.shot(page, "tokens depois de usar");
      });
      await t.step("revogar: “Cancelar” mantém, revogar vale na hora", async () => {
        await page.getByRole("button", { name: "Revogar E2E completo" }).click();
        const d = page.getByRole("dialog");
        await t.see(d);
        await d.getByRole("button", { name: "Cancelar", exact: true }).click();
        assert.equal((await v1("GET", "/api/v1/me", full.value)).status, 200);
        for (const x of [["E2E completo", full], ["E2E leitura", readOnly]]) {
          await page.getByRole("button", { name: `Revogar ${x[0]}` }).click();
          await d.getByRole("button", { name: /^Revogar/ }).click();
          await t.until(async () => (await v1("GET", "/api/v1/me", x[1].value)).status === 401, `o token ${x[0]} continua valendo depois de revogado`);
          run.deleted(x[1].entry);
        }
        await t.shot(page, "tokens revogados");
      });
      await t.step("excluir o desenho que a API criou", async () => {
        await purge(run, sceneId);
        run.deleted(run.ledger.find((e) => e.label === "E2E pela API"));
      });
    },
  },
};

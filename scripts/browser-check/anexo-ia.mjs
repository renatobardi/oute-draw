// #149: foto, print ou PDF no diálogo de IA. Dirige o app local no Firefox, a 1280 e a 390 px, e confere as ações da tela:
// "Novo desenho" > "Descrever para a IA" (a dica), o diálogo "Gerar diagrama" com o botão de anexo, o arquivo escolhido
// (nome, tamanho, remover), os avisos de tipo e de tamanho antes de enviar, a recusa do servidor (PDF com páginas demais),
// o servidor sem modelo de visão (botão desligado) e o envio, que insere o diagrama no canvas.
// A IA é simulada: o servidor local não tem chave do OpenRouter (#6). A rota `/api/ai/image-to-diagram` é atendida pelo
// script com a resposta escrita à mão de `internal/server/testdata/quadro-branco.resposta.dsl`; o servidor de verdade é coberto
// pelos testes de Go (internal/server/ai_image_test.go). O que o navegador envia (multipart com o arquivo) é conferido aqui.
// Uso: node anexo-ia.mjs   (variáveis: DRAW_URL, DRAW_PR, DRAW_SHOTS, DRAW_FASE = antes|depois)
import { readFileSync } from "node:fs";
import { api, base, launch, log, open, shot, widths } from "./lib.mjs";

const PR = Number(process.env.DRAW_PR ?? 0);
const FASE = process.env.DRAW_FASE ?? "depois";
const FOTO = new URL("../../internal/server/testdata/quadro-branco.png", import.meta.url).pathname;
const RESPOSTA = readFileSync(new URL("../../internal/server/testdata/quadro-branco.resposta.dsl", import.meta.url), "utf8").trim();

const b = await launch();
let falhas = 0;
const confere = (ok, msg) => {
  if (!ok) falhas++;
  log(`${ok ? "ok" : "FALHA"} ${msg}`);
};

for (const width of widths) {
  const { ctx, page } = await open(b, { width, theme: "claro" });
  await page.goto(base);
  // 1. Novo desenho: a dica do cartão "Descrever para a IA".
  await page.getByRole("button", { name: "Novo desenho" }).first().click();
  const cartao = page.getByRole("button", { name: /Descrever para a IA/ });
  await cartao.waitFor();
  const dica = (await cartao.textContent()) ?? "";
  log(`${width} dica do cartão: ${dica}`);
  if (FASE === "depois") confere(/anexe foto, print ou PDF/.test(dica), `${width}: a dica do cartão fala de foto, print e PDF`);
  await shot(page, PR, `03-workspace-novo-desenho-${FASE}-${width}`);

  // 2. O cartão abre um quadro em branco no editor.
  await cartao.click();
  await page.waitForURL(/\/scene\//);
  const botaoIa = page.getByRole("button", { name: "Texto para diagrama (IA)" });
  await botaoIa.waitFor();
  await page.waitForTimeout(800);
  await botaoIa.click();
  const dialogo = page.getByRole("dialog", { name: "Gerar diagrama" });
  await dialogo.waitFor();
  await page.waitForTimeout(400);
  const anexar = dialogo.getByRole("button", { name: "Anexar foto, print ou PDF" });
  if (FASE === "antes") {
    confere((await anexar.count()) === 0, `${width}: antes, o diálogo não tem botão de anexo`);
    await shot(page, PR, `05-editor-ia-dialogo-${FASE}-${width}`);
    await ctx.close();
    continue;
  }
  confere((await anexar.count()) === 1 && (await anexar.isEnabled()), `${width}: o diálogo tem o botão "Anexar foto, print ou PDF", ativo`);
  const enviar = dialogo.getByRole("button", { name: /Inserir no desenho/ });
  confere(await enviar.isDisabled(), `${width}: sem texto e sem arquivo, "Inserir no desenho" está desligado`);
  await shot(page, PR, `05-editor-ia-dialogo-${FASE}-${width}`);

  // 3. Arquivo que o servidor recusaria: o aviso vem antes do envio.
  let envios = 0;
  let corpo;
  await page.route("**/api/ai/image-to-diagram", async (route) => {
    envios++;
    corpo = route.request().postDataBuffer();
    const ct = route.request().headers()["content-type"] ?? "";
    log(`${width} envio: ${ct.split(";")[0]}, ${corpo?.length} bytes`);
    if (envios === 1) {
      await route.fulfill({ status: 400, contentType: "application/json", body: JSON.stringify({ error: "the PDF has more than 10 pages", code: "pdf_too_many_pages" }) });
      return;
    }
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ dsl: RESPOSTA, type: "arquitetura", frames: 1 }) });
  });
  const seletor = dialogo.locator('input[type="file"]');
  await seletor.setInputFiles({ name: "animacao.gif", mimeType: "image/gif", buffer: Buffer.from("GIF89a") });
  await dialogo.getByRole("alert").waitFor();
  confere(/PNG, JPEG ou WebP, ou um PDF/.test((await dialogo.getByRole("alert").textContent()) ?? ""), `${width}: .gif é avisado antes do envio`);
  await shot(page, PR, `05-editor-ia-anexo-tipo-recusado-${FASE}-${width}`);
  await seletor.setInputFiles({ name: "grande.png", mimeType: "image/png", buffer: Buffer.alloc(5 * 1024 * 1024 + 1) });
  confere(/maior que 5 MB/.test((await dialogo.getByRole("alert").textContent()) ?? ""), `${width}: imagem acima de 5 MB é avisada antes do envio`);
  confere(envios === 0, `${width}: nenhum desses arquivos foi enviado (${envios} envios)`);

  // 4. PDF: passa no navegador, o servidor recusa (páginas demais) e o arquivo continua anexado.
  await seletor.setInputFiles({ name: "longo.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4\n") });
  await enviar.click();
  await dialogo.getByText(/mais de 10 páginas/).waitFor();
  confere(envios === 1 && (await dialogo.getByText("longo.pdf").count()) > 0, `${width}: o servidor recusou o PDF (400, páginas demais) e o arquivo continua anexado`);
  await shot(page, PR, `05-editor-ia-anexo-pdf-recusado-${FASE}-${width}`);

  // 5. A foto do quadro com uma dica: sai como multipart com o arquivo e a dica, e o diagrama entra no canvas.
  await dialogo.getByRole("button", { name: "Remover o anexo" }).click();
  confere((await anexar.count()) === 1, `${width}: remover o anexo devolve o botão de anexar`);
  await seletor.setInputFiles(FOTO);
  await dialogo.getByLabel("Dica sobre o arquivo (opcional)").fill("arquitetura do login");
  confere(await enviar.isEnabled(), `${width}: com a foto anexada, "Inserir no desenho" está ativo`);
  await shot(page, PR, `05-editor-ia-anexo-foto-${FASE}-${width}`);
  await enviar.click();
  await dialogo.waitFor({ state: "hidden" });
  const texto = corpo?.toString("latin1") ?? "";
  confere(envios === 2 && /name="file"; filename="quadro-branco.png"/.test(texto) && /name="prompt"\r\n\r\narquitetura do login/.test(texto), `${width}: o envio é multipart com o arquivo e a dica`);
  confere(texto.includes("\x89PNG"), `${width}: o corpo leva os bytes do PNG`);
  await page.waitForTimeout(1500);
  await shot(page, PR, `05-editor-ia-anexo-resultado-${FASE}-${width}`);
  await ctx.close();

  // 6. Servidor sem modelo de visão: o botão fica desligado e o texto avisa.
  const sem = await open(b, { width, theme: "claro" });
  await sem.page.route("**/api/ai/status", async (route) => {
    const r = await route.fetch();
    await route.fulfill({ response: r, json: { ...(await r.json()), visionEnabled: false } });
  });
  await sem.page.goto(base);
  const cena = (await api(sem.page, "POST", "/api/scenes", { title: "Sem visão" })).body;
  await sem.page.goto(`${base}/scene/${cena.scene?.id ?? cena.id}`);
  await sem.page.getByRole("button", { name: "Texto para diagrama (IA)" }).click();
  const d2 = sem.page.getByRole("dialog", { name: "Gerar diagrama" });
  await d2.getByText(/Ler foto e PDF não está configurado/).waitFor();
  confere(await d2.getByRole("button", { name: "Anexar foto, print ou PDF" }).isDisabled(), `${width}: sem modelo de visão, o botão de anexar está desligado`);
  await shot(sem.page, PR, `05-editor-ia-anexo-desligado-${FASE}-${width}`);
  await sem.ctx.close();
}
await b.close();
log(falhas ? `${falhas} FALHA(S)` : "todas as conferências ok");
process.exit(falhas ? 1 : 0);

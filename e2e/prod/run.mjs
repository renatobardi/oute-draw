#!/usr/bin/env node
// Roteiro de ponta a ponta do Draw, pela interface, num workspace descartável (docs/teste-e2e-producao.md).
// Uso: node run.mjs            (variáveis: lib/harness.mjs, função config)
import { mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { Run, SLUG_RE, Skip, T, config } from "./lib/harness.mjs";
import { parseParte, partir } from "./lib/partes.mjs";
import { render, stamp } from "./lib/report.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const run = new Run(config());
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a.map((x) => run.mask(x)));

async function preflight() {
  if (!run.cfg.local && !run.cfg.cookie) throw new Error("E2E_SESSION_COOKIE está vazio: sem sessão o roteiro não entra.");
  if (run.cfg.cookie) for (const part of run.cfg.cookie.split(/;\s*/)) run.secret(part.includes("=") ? part.slice(part.indexOf("=") + 1) : part);
  const r = await run.api("GET", "/api/me");
  if (r.status !== 200 || !r.json?.user?.email) throw new Error(`A sessão não vale mais: GET /api/me respondeu ${r.status}. Renove o segredo E2E_SESSION_COOKIE (docs/teste-e2e-producao.md).`);
  run.me = r.json;
  if (run.cfg.expectEmail && r.json.user.email.toLowerCase() !== run.cfg.expectEmail) throw new Error("A sessão é de outra conta, e não da que o roteiro espera (E2E_EXPECT_EMAIL).");
  log(`sessão válida; ${r.json.workspaces.length} workspace(s) na conta`);
  // O que uma execução interrompida deixou para trás.
  for (const w of r.json.workspaces.filter((w) => SLUG_RE.test(w.slug) && w.role === "owner")) {
    const before = run.slug;
    run.slug = w.slug;
    const d = await run.api("DELETE", run.w("/api/workspace"), { confirm: w.slug });
    run.slug = before;
    run.note(`Workspace ${w.slug}, de uma execução anterior, ${d.status === 202 ? "foi excluído agora" : `não saiu (status ${d.status})`}.`);
  }
}

/** Uma tentativa de uma jornada; o resultado (passos, capturas, erro) fica em `res`. */
async function attempt(suite, name, fn, res) {
  const t = new T(run, suite, name);
  Object.assign(res, { status: "ok", error: undefined, reason: undefined, steps: t.steps, shots: t.shots });
  try {
    await fn(t, run);
  } catch (e) {
    if (e instanceof Skip) {
      res.status = "pulado";
      res.reason = e.message;
    } else {
      res.status = "falhou";
      res.error = `${e.message}${e.cause ? `\n${String(e.cause.message).split("\n").slice(0, 6).join("\n")}` : ""}`;
      for (const p of t.pages) if (!p.isClosed()) await t.shot(p, "no momento da falha");
    }
  }
  await t.close();
}

async function cleanup() {
  for (const e of [...run.ledger].reverse()) {
    if (e.state !== "criado" || !e.undo) continue;
    try {
      await e.undo();
      e.state = "apagado na limpeza final";
    } catch (err) {
      e.state = `FICOU: ${String(err.message).slice(0, 160)}`;
    }
  }
  if (!run.me) return;
  const me = await run.api("GET", "/api/me");
  const left = (me.json?.workspaces ?? []).filter((w) => SLUG_RE.test(w.slug));
  for (const w of left) run.ledger.push({ kind: "workspace", label: w.slug, at: new Date(), state: "FICOU: ainda aparece na conta depois da limpeza" });
}

async function main() {
  const files = readdirSync(join(here, "suites")).filter((f) => f.endsWith(".mjs")).sort();
  const suites = [];
  for (const f of files) suites.push({ file: f, ...(await import(pathToFileURL(join(here, "suites", f)).href)).default });
  // O que o CI roda em cada parte (E2E_PARTE=n/total) sai da lista das suítes, e não de uma lista escrita à mão.
  const parte = parseParte(process.env.E2E_PARTE);
  const mine = parte ? partir(suites.filter((s) => !s.always).map((s) => s.id), parte.total)[parte.n - 1] : null;
  const wanted = (s) => (mine ? s.always || mine.includes(s.id) : !run.cfg.suites.length || s.always || run.cfg.suites.some((w) => s.id === w || s.id.startsWith(`${w}-`) || s.id.split("-")[0] === w));
  if (process.argv.includes("--listar")) {
    // Sem navegador e sem rede: o que o roteiro tem, para o CI conferir que nenhuma jornada ficou de fora.
    console.log(JSON.stringify({ jornadas: suites.flatMap((s) => Object.keys(s.tests).map((name) => ({ suite: s.id, name }))), partes: parte ? undefined : suites.map((s) => s.id) }));
    return;
  }
  await run.launch();
  try {
    await preflight().catch((e) => {
      run.fatal = e.message;
      log("✗", e.message);
    });
    for (const suite of suites.filter(wanted)) {
      log(`▸ ${suite.id} · ${suite.title}`);
      for (const [name, fn] of Object.entries(suite.tests)) {
        const res = { suite: suite.id, suiteTitle: suite.title, name, status: "ok", ms: 0, steps: [], shots: [] };
        run.results.push(res);
        const t0 = Date.now();
        if (suite.needsSession !== false && !run.me) {
          res.status = "bloqueado";
          res.reason = "Sem sessão válida.";
        } else if (suite.needsWorkspace !== false && !run.slug) {
          res.status = "bloqueado";
          res.reason = "O workspace descartável não foi criado; sem ele nada é escrito.";
        } else {
          const ledger = run.ledger.length;
          const errors = run.gatewayErrors;
          await attempt(suite, name, fn, res);
          // Só um erro da frente do app (deploy no meio do roteiro) dá direito a repetir, e uma vez só.
          // As suítes 02 e 99 criam e excluem o workspace: não se repetem.
          if (res.status === "falhou" && run.gatewayErrors > errors && !suite.always) {
            const first = res.error.split("\n")[0];
            log(`  ↻ ${name}: o servidor respondeu 502, 503 ou 504; esperando ele voltar para repetir`);
            if (await run.backOnline()) {
              // O que não sair aqui continua no registro, e a limpeza final tenta de novo.
              await run.undoSince(ledger).catch((e) => log(`    a tentativa anterior não saiu inteira: ${e.message}`));
              await attempt(suite, name, fn, res);
              const text = `O servidor respondeu 502, 503 ou 504 durante a jornada, que foi repetida uma vez. Primeira tentativa: ${first}`;
              res.steps.unshift({ name: text, status: "aviso", ms: 0 });
              run.note(`${suite.id} · ${name}: ${text}`);
            }
          }
        }
        res.ms = Date.now() - t0;
        log(`  ${res.status === "ok" ? "✓" : res.status === "falhou" ? "✗" : "–"} ${name} (${res.ms} ms)${res.error ? `\n    ${res.error.split("\n")[0]}` : ""}${res.reason ? `: ${res.reason}` : ""}`);
      }
    }
  } catch (e) {
    run.fatal = e.message;
    log("✗", e.message);
  } finally {
    await cleanup().catch((e) => (run.fatal = `${run.fatal ? `${run.fatal}\n` : ""}A limpeza final falhou: ${e.message}`));
    await run.browser?.close().catch(() => {});
  }
  const finished = new Date();
  mkdirSync(run.cfg.out, { recursive: true });
  const file = join(run.cfg.out, `relatorio-e2e-${stamp(run.startedAt)}.html`);
  writeFileSync(file, render(run, finished));
  const failed = run.results.filter((r) => r.status === "falhou").length;
  const left = run.ledger.filter((e) => e.state === "criado" || e.state.startsWith("FICOU")).length;
  const summary = { relatorio: file, jornadas: run.results.length, passaram: run.results.filter((r) => r.status === "ok").length, falharam: failed, puladas: run.results.filter((r) => r.status === "pulado" || r.status === "bloqueado").length, ficaram: left, barrados: run.blocked.length, fatal: run.fatal ? run.mask(run.fatal) : "" };
  // O que o `resumo` do e2e/ci.sh confere: cada jornada com o seu fim, e o tempo da parte.
  const jornadas = run.results.map((r) => ({ suite: r.suite, name: r.name, status: r.status, reason: r.reason ?? "", ms: r.ms }));
  Object.assign(summary, { parte: parte ? `${parte.n}/${parte.total}` : "", tempoMs: finished - run.startedAt, jornadasLista: jornadas });
  writeFileSync(join(run.cfg.out, "resumo.json"), `${JSON.stringify(summary, null, 2)}\n`);
  log(JSON.stringify(summary));
  process.exitCode = failed || left || run.fatal ? 1 : 0;
}

await main();

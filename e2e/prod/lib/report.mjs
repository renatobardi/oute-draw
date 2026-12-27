// O relatório: um HTML só, sem nada de fora, com as capturas embutidas.
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const dur = (ms) => (ms >= 60000 ? `${Math.floor(ms / 60000)} min ${Math.round((ms % 60000) / 1000)} s` : ms >= 1000 ? `${(ms / 1000).toFixed(1)} s` : `${ms} ms`);
const pad = (n) => String(n).padStart(2, "0");

/** 20261226T013000Z: o instante do início, no nome do arquivo. */
export const stamp = (d) => `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}Z`;

const LABEL = { ok: "passou", falhou: "falhou", pulado: "pulado", bloqueado: "bloqueado", aviso: "aviso" };

export function render(run, finishedAt) {
  const m = (s) => esc(run.mask(s));
  const count = (st) => run.results.filter((r) => r.status === st).length;
  const total = run.results.length;
  const failed = count("falhou");
  const leftovers = run.ledger.filter((e) => e.state === "criado" || e.state.startsWith("FICOU"));
  const notRun = count("pulado") + count("bloqueado");
  // Jornada que não rodou não prova nada: o título não diz "tudo passou" por cima dela.
  const verdict = failed || leftovers.length || run.fatal ? "falhou" : notRun ? "parcial" : "ok";
  const VERDICT = { ok: "tudo passou", parcial: `passou, com ${notRun} ${notRun === 1 ? "jornada que não rodou" : "jornadas que não rodaram"}`, falhou: "há falha" };
  const local = new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "medium", timeZone: "America/Sao_Paulo" }).format(run.startedAt);
  const suites = [];
  for (const r of run.results) {
    let s = suites.find((x) => x.id === r.suite);
    if (!s) suites.push((s = { id: r.suite, title: r.suiteTitle, tests: [] }));
    s.tests.push(r);
  }
  const suiteStatus = (s) => (s.tests.some((t) => t.status === "falhou") ? "falhou" : s.tests.some((t) => t.status === "bloqueado") ? "bloqueado" : s.tests.every((t) => t.status === "pulado") ? "pulado" : "ok");
  const test = (t) => `
    <details class="test ${t.status}"${t.status === "falhou" ? " open" : ""}>
      <summary><span class="badge ${t.status}">${LABEL[t.status]}</span><span class="name">${m(t.name)}</span><span class="ms">${dur(t.ms)}</span></summary>
      ${t.error ? `<pre class="error">${m(t.error)}</pre>` : ""}
      ${t.reason ? `<p class="reason">${m(t.reason)}</p>` : ""}
      ${t.steps.length ? `<ol class="steps">${t.steps.map((s) => `<li class="${s.status}"><span>${m(s.name)}</span><span class="ms">${s.status === "ok" ? dur(s.ms) : LABEL[s.status]}</span></li>`).join("")}</ol>` : ""}
      ${t.shots.length ? `<div class="shots">${t.shots.map((s) => `<figure><img loading="lazy" alt="${m(s.label)}" src="data:image/jpeg;base64,${s.data}"><figcaption>${m(s.label)}${s.width ? ` · ${s.width} px` : ""}</figcaption></figure>`).join("")}</div>` : ""}
    </details>`;
  return `<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Draw · teste de ponta a ponta · ${stamp(run.startedAt)}</title>
<style>
:root{color-scheme:light dark;--bg:#faf9f7;--card:#fff;--ink:#1d1b19;--mute:#6b655f;--line:#e4dfda;--ok:#267b4c;--okbg:#daf3e1;--bad:#c13c36;--badbg:#ffe7e4;--skip:#8a6100;--skipbg:#fdecd1;--info:#1f6cb0;--infobg:#ddedff}
@media (prefers-color-scheme:dark){:root{--bg:#171513;--card:#211e1b;--ink:#f1eeeb;--mute:#a8a19a;--line:#38332e;--ok:#7fd3a0;--okbg:#17382a;--bad:#ff9d96;--badbg:#4a1f1c;--skip:#f0c060;--skipbg:#3f3212;--info:#8cc4ff;--infobg:#17324d}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:15px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
main{max-width:1080px;margin:0 auto;padding:32px 20px 64px}
h1{font-size:26px;margin:0 0 4px;letter-spacing:-.01em}h2{font-size:18px;margin:36px 0 12px}
.sub{color:var(--mute);margin:0 0 24px}.sub code{font-size:13px}
.verdict{display:inline-block;padding:2px 12px;border-radius:999px;font-weight:600;font-size:14px;vertical-align:middle;margin-left:8px}
.verdict.ok{background:var(--okbg);color:var(--ok)}.verdict.falhou{background:var(--badbg);color:var(--bad)}.verdict.parcial{background:var(--skipbg);color:var(--skip)}
.cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:12px}
.card{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:14px 16px}
.card b{display:block;font-size:24px;line-height:1.2;font-variant-numeric:tabular-nums;white-space:nowrap}.card span{color:var(--mute);font-size:13px}
.card.ok b{color:var(--ok)}.card.bad b{color:var(--bad)}.card.skip b{color:var(--skip)}
dl.meta{display:grid;grid-template-columns:max-content 1fr;gap:4px 16px;background:var(--card);border:1px solid var(--line);border-radius:10px;padding:14px 16px;margin:12px 0 0}
dl.meta dt{color:var(--mute)}dl.meta dd{margin:0;word-break:break-word}
.suite{background:var(--card);border:1px solid var(--line);border-radius:10px;margin:0 0 12px;overflow:hidden}
.suite>header{display:flex;gap:10px;align-items:center;padding:12px 16px;border-bottom:1px solid var(--line)}
.suite>header h3{margin:0;font-size:15px;flex:1}.suite>header small{color:var(--mute)}
.test{border-bottom:1px solid var(--line)}.test:last-child{border-bottom:0}
.test>summary{display:flex;gap:10px;align-items:center;padding:9px 16px;cursor:pointer;list-style:none}
.test>summary::-webkit-details-marker{display:none}.test>summary .name{flex:1}
.ms{color:var(--mute);font-size:13px;font-variant-numeric:tabular-nums;white-space:nowrap}
.badge{font-size:12px;font-weight:600;padding:1px 9px;border-radius:999px;white-space:nowrap}
.badge.ok{background:var(--okbg);color:var(--ok)}.badge.falhou{background:var(--badbg);color:var(--bad)}
.badge.pulado,.badge.bloqueado{background:var(--skipbg);color:var(--skip)}
.error{margin:0 16px 12px;padding:10px 12px;background:var(--badbg);color:var(--bad);border-radius:8px;white-space:pre-wrap;word-break:break-word;font-size:13px}
.reason{margin:0 16px 12px;color:var(--skip)}
.steps{margin:0 16px 12px 36px;padding:0;font-size:14px}.steps li{display:flex;gap:12px;justify-content:space-between;padding:2px 0}
.steps li.falhou{color:var(--bad);font-weight:600}.steps li.aviso,.steps li.pulado{color:var(--skip)}
.shots{display:grid;grid-template-columns:repeat(auto-fill,minmax(260px,1fr));gap:12px;padding:0 16px 14px}
.shots figure{margin:0}.shots img{width:100%;border:1px solid var(--line);border-radius:6px;display:block;cursor:zoom-in}
.shots figure.big{grid-column:1/-1}.shots figure.big img{cursor:zoom-out}
td.when{white-space:nowrap}
.shots figcaption{font-size:12px;color:var(--mute);margin-top:4px}
.scroll{overflow-x:auto;background:var(--card);border:1px solid var(--line);border-radius:10px}
table{border-collapse:collapse;width:100%;font-size:14px}th,td{text-align:left;padding:8px 14px;border-bottom:1px solid var(--line);vertical-align:top}
th{color:var(--mute);font-weight:500;font-size:13px}tr:last-child td{border-bottom:0}
td.left{color:var(--bad);font-weight:600}
ul.notes{background:var(--card);border:1px solid var(--line);border-radius:10px;margin:0;padding:12px 16px 12px 34px}
.fatal{background:var(--badbg);color:var(--bad);border-radius:10px;padding:12px 16px;margin:16px 0;white-space:pre-wrap}
footer{color:var(--mute);font-size:13px;margin-top:40px}
</style>
</head>
<body>
<main>
<h1>Draw · teste de ponta a ponta <span class="verdict ${verdict}">${VERDICT[verdict]}</span></h1>
<p class="sub">Execução de <strong>${esc(local)}</strong> (horário de Brasília) · <code>${esc(run.startedAt.toISOString())}</code></p>
${run.fatal ? `<div class="fatal">${m(run.fatal)}</div>` : ""}
<div class="cards">
  <div class="card"><b>${total}</b><span>jornadas</span></div>
  <div class="card ok"><b>${count("ok")}</b><span>passaram</span></div>
  <div class="card ${failed ? "bad" : ""}"><b>${failed}</b><span>falharam</span></div>
  <div class="card ${notRun ? "skip" : ""}"><b>${notRun}</b><span>puladas ou bloqueadas</span></div>
  <div class="card ${leftovers.length ? "bad" : "ok"}"><b>${leftovers.length}</b><span>itens que ficaram</span></div>
  <div class="card"><b>${esc(dur(finishedAt - run.startedAt))}</b><span>duração</span></div>
</div>
<dl class="meta">
  <dt>Alvo</dt><dd>${esc(run.cfg.host)}</dd>
  <dt>Navegador</dt><dd>${esc(run.cfg.browser)} ${esc(run.browserVersion ?? "")}</dd>
  <dt>Workspace do teste</dt><dd>${run.slug ? `<code>${esc(run.slug)}</code>` : "não foi criado"}</dd>
  <dt>Suítes pedidas</dt><dd>${run.cfg.suites.length ? esc(run.cfg.suites.join(", ")) : "todas"}</dd>
  ${run.cfg.commit ? `<dt>Commit do roteiro</dt><dd><code>${esc(run.cfg.commit.slice(0, 12))}</code></dd>` : ""}
  ${run.cfg.runUrl ? `<dt>Execução</dt><dd>${esc(run.cfg.runUrl)}</dd>` : ""}
</dl>

<h2>Jornadas</h2>
${suites.map((s) => `<section class="suite"><header><span class="badge ${suiteStatus(s)}">${LABEL[suiteStatus(s)]}</span><h3>${esc(s.id)} · ${esc(s.title)}</h3><small>${s.tests.filter((t) => t.status === "ok").length} de ${s.tests.length}</small></header>${s.tests.map(test).join("")}</section>`).join("")}

<h2>Limpeza</h2>
${
  run.ledger.length
    ? `<div class="scroll"><table><thead><tr><th>O quê</th><th>Qual</th><th>Criado às</th><th>Estado</th></tr></thead><tbody>${run.ledger
        .map((e) => `<tr><td>${esc(e.kind)}</td><td>${m(e.label)}</td><td class="when">${esc(e.at.toISOString().slice(11, 19))} UTC</td><td class="${e.state === "criado" || e.state.startsWith("FICOU") ? "left" : ""}">${m(e.state === "criado" ? "FICOU" : e.state)}</td></tr>`)
        .join("")}</tbody></table></div>`
    : "<p>Nada foi criado.</p>"
}

${run.blocked.length ? `<h2>Pedidos barrados pela guarda</h2><ul class="notes">${run.blocked.map((b) => `<li>${m(b)}</li>`).join("")}</ul>` : ""}
${run.notes.length ? `<h2>Observações</h2><ul class="notes">${run.notes.map((n) => `<li>${m(n)}</li>`).join("")}</ul>` : ""}

<footer>Gerado por <code>e2e/prod/run.mjs</code>. O nome e o e-mail de quem fez login são cobertos nas capturas e trocados no texto. Clique numa captura para ampliar.</footer>
</main>
<script>
document.addEventListener("click", (e) => { const f = e.target.closest(".shots figure"); if (f) f.classList.toggle("big"); });
</script>
</body>
</html>
`;
}

#!/usr/bin/env node
// `npm audit` da árvore de produção do web, julgado contra a triagem versionada em
// web/audit-excecoes.json. Falha quando:
//   - há aviso no nível de falha (ou acima) que não está na triagem;
//   - uma exceção da triagem não casa mais com nenhum aviso (exceção velha não fica);
//   - uma exceção está sem motivo, ou a triagem está malformada.
// Uso: node scripts/npm-audit.mjs [--input relatorio.json] [--excecoes arquivo.json]
//   --input lê um relatório `npm audit --json` já salvo em vez de rodar o npm (testes).
import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const ORDEM = ["info", "low", "moderate", "high", "critical"];

/** Os avisos de origem do relatório: um por (pacote, GHSA). Os efeitos em cadeia (`via` com nome de pacote) não contam. */
export const avisos = (relatorio) => {
  const vistos = new Map();
  for (const [pacote, v] of Object.entries(relatorio?.vulnerabilities ?? {})) {
    for (const via of v.via ?? []) {
      if (typeof via !== "object" || via === null) continue;
      const aviso = String(via.url ?? "").match(/GHSA(-[0-9a-z]{4}){3}/)?.[0] ?? `npm-${via.source}`;
      const chave = `${pacote}|${aviso}`;
      const anterior = vistos.get(chave);
      // O mesmo GHSA aparece uma vez por faixa de versão: fica a severidade mais alta.
      if (!anterior || ORDEM.indexOf(via.severity) > ORDEM.indexOf(anterior.severidade)) {
        vistos.set(chave, { pacote, aviso, severidade: String(via.severity), titulo: String(via.title ?? "") });
      }
    }
  }
  return [...vistos.values()].sort((a, b) => (a.pacote + a.aviso).localeCompare(b.pacote + b.aviso));
};

/** Julga o relatório contra a triagem. Devolve os erros (lista vazia = passa) e o que foi aceito por exceção ou por nível. */
export const avaliar = (relatorio, triagem) => {
  const erros = [];
  const nivel = ORDEM.indexOf(triagem?.nivel);
  if (nivel < 0) return { erros: [`triagem: "nivel" tem de ser um de ${ORDEM.join(", ")}`], aceitos: [], abaixo: [] };
  if (!Array.isArray(triagem.excecoes)) return { erros: ['triagem: "excecoes" tem de ser uma lista'], aceitos: [], abaixo: [] };
  if (!relatorio || typeof relatorio.vulnerabilities !== "object" || relatorio.vulnerabilities === null || relatorio.error) {
    return { erros: [`o npm audit não devolveu um relatório: ${JSON.stringify(relatorio?.error ?? relatorio)?.slice(0, 300)}`], aceitos: [], abaixo: [] };
  }

  const excecoes = new Map();
  for (const [i, e] of triagem.excecoes.entries()) {
    const onde = `triagem: exceção ${i + 1}`;
    if (typeof e?.pacote !== "string" || !e.pacote || typeof e?.aviso !== "string" || !e.aviso) {
      erros.push(`${onde} sem "pacote" ou "aviso"`);
      continue;
    }
    if (typeof e.motivo !== "string" || e.motivo.trim().length < 20) erros.push(`${onde} (${e.pacote} ${e.aviso}) sem "motivo" escrito`);
    const chave = `${e.pacote}|${e.aviso}`;
    if (excecoes.has(chave)) erros.push(`${onde} (${e.pacote} ${e.aviso}) repetida`);
    excecoes.set(chave, false);
  }

  const aceitos = [];
  const abaixo = [];
  for (const a of avisos(relatorio)) {
    const chave = `${a.pacote}|${a.aviso}`;
    if (excecoes.has(chave)) {
      excecoes.set(chave, true);
      aceitos.push(a);
    } else if (!ORDEM.includes(a.severidade) || ORDEM.indexOf(a.severidade) >= nivel) {
      // Severidade desconhecida conta como acima do nível: na dúvida, falha.
      erros.push(`${a.severidade}: ${a.pacote} ${a.aviso} (${a.titulo}) fora da triagem`);
    } else {
      abaixo.push(a);
    }
  }
  for (const [chave, usada] of excecoes) {
    if (!usada) erros.push(`triagem: a exceção ${chave.replaceAll("|", " ")} não casa com nenhum aviso; remova-a`);
  }
  return { erros, aceitos, abaixo };
};

const rodarAudit = (cwd) =>
  new Promise((resolve, reject) => {
    // O npm sai com 1 quando há aviso: quem decide é o relatório, não o código de saída.
    execFile("npm", ["audit", "--omit=dev", "--json"], { cwd, maxBuffer: 64 << 20 }, (err, stdout) => {
      try {
        resolve(JSON.parse(stdout));
      } catch {
        reject(new Error(`npm audit não devolveu JSON (${err?.message ?? "saída vazia"})`));
      }
    });
  });

const main = async () => {
  const args = process.argv.slice(2);
  const opcao = (nome) => (args.includes(nome) ? args[args.indexOf(nome) + 1] : undefined);
  const web = fileURLToPath(new URL("../web/", import.meta.url));
  const triagem = JSON.parse(await readFile(opcao("--excecoes") ?? `${web}audit-excecoes.json`, "utf8"));
  const entrada = opcao("--input");
  const relatorio = entrada ? JSON.parse(await readFile(entrada, "utf8")) : await rodarAudit(web);

  const { erros, aceitos, abaixo } = avaliar(relatorio, triagem);
  for (const a of aceitos) console.log(`exceção     ${a.severidade.padEnd(8)} ${a.pacote} ${a.aviso}`);
  for (const a of abaixo) console.log(`abaixo de ${triagem.nivel}: ${a.severidade.padEnd(8)} ${a.pacote} ${a.aviso} (${a.titulo})`);
  for (const e of erros) console.error(`FALHA ${e}`);
  if (erros.length) {
    console.error(`npm audit: ${erros.length} falha(s). Corrija a dependência, ou registre a exceção com motivo em web/audit-excecoes.json.`);
    process.exit(1);
  }
  console.log(`npm audit: nenhum aviso ${triagem.nivel} ou acima fora da triagem (${aceitos.length} exceção(ões), ${abaixo.length} abaixo do nível).`);
};

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((e) => {
    console.error(`FALHA ${e.message}`);
    process.exit(1);
  });
}

// O veredito do CI sobre todas as partes do E2E (#604). Lê o `resumo.json` de cada parte e reprova se faltou resultado,
// se nenhuma jornada rodou, se alguma falhou, se pulou o que não estava na lista de puladas, se uma jornada do roteiro
// não aparece em parte nenhuma ou se uma parte passou do teto de tempo. Uso: node resumo.mjs <pasta das partes> <jornadas.json> <puladas.json>
import { existsSync, readFileSync, readdirSync, writeFileSync, appendFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

export const TETO_MS = 10 * 60 * 1000;
const key = (j) => `${j.suite}\u0000${j.name}`;

/**
 * `parts`: os resumos lidos, um por parte. `expected`: as jornadas que o roteiro tem. `skippable`: as que podem pular.
 * Devolve { problemas, ... }: vazio é aprovado.
 */
export const judge = ({ parts, expected, skippable }) => {
  const problems = [];
  const totals = new Set(parts.map((p) => Number(/\/(\d+)$/.exec(p.parte ?? "")?.[1])));
  const total = [...totals][0];
  if (totals.size !== 1 || !total) problems.push("as partes não dizem de quantas são (E2E_PARTE)");
  else {
    const have = new Set(parts.map((p) => p.parte));
    for (let n = 1; n <= total; n++) if (!have.has(`${n}/${total}`)) problems.push(`faltou o resultado da parte ${n}/${total}`);
  }
  const results = new Map();
  for (const p of parts) {
    if (p.fatal) problems.push(`a parte ${p.parte} parou: ${p.fatal.split("\n")[0]}`);
    if (p.ficaram) problems.push(`a parte ${p.parte} deixou ${p.ficaram} item(ns) para trás no app de teste`);
    if (p.tempoMs > TETO_MS) problems.push(`a parte ${p.parte} levou ${Math.round(p.tempoMs / 1000)} s, mais que o teto de ${TETO_MS / 1000} s`);
    for (const j of p.jornadasLista ?? []) results.set(key(j), [...(results.get(key(j)) ?? []), j]);
  }
  const all = [...results.values()].flat();
  if (all.length === 0) problems.push("nenhuma jornada rodou");
  for (const j of expected) if (!results.has(key(j))) problems.push(`a jornada "${j.suite} · ${j.name}" não rodou em parte nenhuma`);
  const known = new Set(expected.map(key));
  for (const k of results.keys()) if (!known.has(k)) problems.push(`a jornada "${k.replace("\u0000", " · ")}" rodou e o roteiro não a lista`);
  const allowed = new Map(skippable.map((s) => [key(s), s.motivo]));
  for (const j of all) {
    if (j.status === "falhou") problems.push(`falhou: ${j.suite} · ${j.name}`);
    else if (j.status !== "ok" && !allowed.has(key(j))) problems.push(`${j.status} fora da lista de puladas: ${j.suite} · ${j.name}${j.reason ? ` (${j.reason})` : ""}`);
  }
  const count = (s) => all.filter((j) => j.status === s).length;
  return { problems, total, jornadas: all.length, passaram: count("ok"), puladas: all.length - count("ok") - count("falhou"), falharam: count("falhou"), puladasMotivo: all.filter((j) => j.status !== "ok" && j.status !== "falhou" && allowed.has(key(j))).map((j) => ({ ...j, motivo: allowed.get(key(j)) })) };
};

export const markdown = (parts, v) =>
  [
    "## E2E, resultado",
    "",
    v.problems.length ? `**Reprovado:** ${v.problems.length} problema(s).` : "**Aprovado.**",
    "",
    "| Parte | Jornadas | Passaram | Falharam | Puladas | Tempo de teste |",
    "|---|---|---|---|---|---|",
    ...parts.sort((a, b) => a.parte.localeCompare(b.parte)).map((p) => `| ${p.parte} | ${p.jornadas} | ${p.passaram} | ${p.falharam} | ${p.puladas} | ${Math.round(p.tempoMs / 1000)} s |`),
    "",
    `Teto por parte: ${TETO_MS / 60000} min. Jornadas de todas as partes: ${v.jornadas} (${v.passaram} passaram, ${v.falharam} falharam, ${v.puladas} puladas).`,
    ...(v.puladasMotivo.length ? ["", "Puladas, todas na lista de e2e/prod/ci-puladas.json:", ...v.puladasMotivo.map((j) => `- ${j.suite} · ${j.name}: ${j.motivo}`)] : []),
    ...(v.problems.length ? ["", "Problemas:", ...v.problems.map((p) => `- ${p}`)] : []),
    "",
  ].join("\n");

const readParts = (dir) => {
  const parts = [];
  for (const d of readdirSync(dir).filter((x) => x.startsWith("e2e-parte-")).sort()) {
    const f = join(dir, d, "resumo.json");
    if (existsSync(f)) parts.push(JSON.parse(readFileSync(f, "utf8")));
  }
  return parts;
};

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const [dir, listed, skips] = process.argv.slice(2);
  const parts = readParts(dir);
  const v = judge({ parts, expected: JSON.parse(readFileSync(listed, "utf8")).jornadas, skippable: JSON.parse(readFileSync(skips, "utf8")) });
  const text = markdown(parts, v);
  process.stdout.write(text);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, text);
  writeFileSync(join(dir, "resumo.json"), `${JSON.stringify({ aprovado: v.problems.length === 0, ...v, partes: parts.map(({ jornadasLista, ...p }) => p) }, null, 2)}\n`);
  process.exitCode = v.problems.length ? 1 : 0;
}

// O roteiro "contra a base" do estilo (#425, scripts/contra-a-base/estilo.mjs) mede o que diz medir: lê os sete
// diagramas e falha quando um deles não é lido.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

const root = new URL("../..", import.meta.url).pathname;
const made = [];
after(() => made.forEach((dir) => rmSync(dir, { recursive: true, force: true })));

const compara = (base) =>
  spawnSync(process.execPath, [join(root, "scripts/contra-a-base/estilo.mjs"), "compara"], { encoding: "utf8", env: { ...process.env, OUTE_BASE: base, OUTE_OPERACOES: "120", OUTE_SEMENTE: "7" } });

test("a comparação lê as peças próprias de cada um dos sete diagramas", () => {
  const run = compara(root);
  assert.equal(run.status, 0, run.stderr);
  const read = Object.fromEntries([...run.stdout.matchAll(/^diagrama (\S+): (.+)$/gm)].map(([, name, parts]) => [name, parts.split(", ").map((p) => p.split(" ")[0])]));
  const own = { arquitetura: ["node", "group"], isometrico: ["nside"], pecas: ["node", "icon"], sequencia: ["life", "msg"], raia: ["group", "edge"], tabela: ["nfield", "nkey", "nrule"], grade: ["board", "brule", "bname"] };
  assert.deepEqual(Object.keys(read), Object.keys(own), run.stdout);
  for (const [name, parts] of Object.entries(own)) for (const part of parts) assert.ok(read[name].includes(part), `${name} sem ${part}: ${read[name]}`);
  assert.match(run.stdout, /estilo do time [1-9]/);
  assert.match(run.stdout, /oute-compara: 120 operações, 0 diferenças$/m);
});

test("a comparação falha quando um diagrama não é lido", () => {
  // Uma base cuja linguagem recusa todo código: o resto é o desta árvore.
  const base = mkdtempSync(join(tmpdir(), "contra-estilo-"));
  made.push(base);
  const web = join(base, "web");
  for (const dir of ["node_modules", "src/dsl", "src/engine"]) mkdirSync(join(web, dir), { recursive: true });
  writeFileSync(join(web, "package.json"), JSON.stringify({ type: "module", scripts: { icons: "node -e 0", models: "node -e 0" } }));
  const real = (file) => JSON.stringify(join(root, "web/src", file));
  writeFileSync(join(web, "src/dsl/index.ts"), `export * from ${real("dsl/index.ts")};\nimport { parseCode as read } from ${real("dsl/index.ts")};\nexport const parseCode = (source) => ({ ...read(source), errors: [{ line: 1, column: 1, message: "não lido" }] });\n`);
  writeFileSync(join(web, "src/dsl/compile.ts"), `export * from ${real("dsl/compile.ts")};\n`);
  writeFileSync(join(web, "src/dsl/team.ts"), `export * from ${real("dsl/team.ts")};\n`);
  writeFileSync(join(web, "src/engine/draw.ts"), `export * from ${real("engine/draw.ts")};\n`);
  const run = compara(base);
  assert.notEqual(run.status, 0, run.stdout);
  assert.match(run.stderr, /não lido/);
});

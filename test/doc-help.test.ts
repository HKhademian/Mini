import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

const REPO_ROOT = path.resolve(import.meta.dirname, "..");
const MINI_BIN = path.join(REPO_ROOT, "bin", "mini");
const MINI_DOC_BIN = path.join(REPO_ROOT, "bin", "mini-document");
const MINI_HELP_BIN = path.join(REPO_ROOT, "bin", "mini-help");

function runBin(bin: string, args: string[], cwd = REPO_ROOT) {
  return spawnSync(bin, args, { cwd, encoding: "utf8" });
}

test("mini doc lists stdlib modules, renders modules/symbols/files, and emits JSON", () => {
  // 1. Default index
  const idx = runBin(MINI_BIN, ["doc"]);
  assert.equal(idx.status, 0, idx.stderr);
  assert.match(idx.stdout, /^core:/m);
  assert.match(idx.stdout, /core\/list/);
  assert.match(idx.stdout, /^util:/m);
  assert.match(idx.stdout, /^extra:/m);

  // 2. Module reference (both `mini doc` and standalone `mini-document`)
  const mod = runBin(MINI_BIN, ["doc", "core/list"]);
  assert.equal(mod.status, 0, mod.stderr);
  assert.match(mod.stdout, /^module core\/list/m);
  assert.match(mod.stdout, /fn join\(/);
  assert.match(mod.stdout, /fn sorted\(/);
  const modAlias = runBin(MINI_DOC_BIN, ["core/list"]);
  assert.equal(modAlias.status, 0, modAlias.stderr);
  assert.equal(modAlias.stdout, mod.stdout);

  // 3. Symbol reference (dot-qualified `list.join`)
  const sym = runBin(MINI_BIN, ["doc", "list.join"]);
  assert.equal(sym.status, 0, sym.stderr);
  assert.match(sym.stdout, /fn join\(\)/);
  assert.match(sym.stdout, /module: core\/list/);
  assert.match(sym.stdout, /Join text values/);

  // 4. Structured JSON output
  const symJson = JSON.parse(execFileSync(MINI_BIN, ["doc", "--json", "list.join"], { cwd: REPO_ROOT, encoding: "utf8" }));
  assert.equal(symJson.module, "core/list");
  assert.equal(symJson.declaration.name, "join");

  const allJson = JSON.parse(execFileSync(MINI_BIN, ["doc", "--json"], { cwd: REPO_ROOT, encoding: "utf8" }));
  assert.ok(Array.isArray(allJson.modules) && allJson.modules.length > 10);

  // 5. Local .mini file inspection
  const tmp = mkdtempSync(path.join(tmpdir(), "mini-doc-test-"));
  try {
    const filePath = path.join(tmp, "demo.mini");
    writeFileSync(
      filePath,
      [
        "/// Demo module doc.",
        "",
        "/// Add two numbers together.",
        "fn add_pair(a, b) {",
        "    return a + b;",
        "}",
        "",
      ].join("\n"),
    );
    const localDoc = runBin(MINI_BIN, ["doc", filePath]);
    assert.equal(localDoc.status, 0, localDoc.stderr);
    assert.match(localDoc.stdout, /Demo module doc\./);
    assert.match(localDoc.stdout, /fn add_pair\(a, b\)/);
    assert.match(localDoc.stdout, /Add two numbers together\./);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }

  // 6. Unknown target exits 1 with closest suggestions
  const missing = runBin(MINI_BIN, ["doc", "list.j"]);
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /not found: list\.j/);
  assert.match(missing.stderr, /list\.join/);
});

test("mini help looks up commands, docs, sections, stdlib symbols, and suggests on unknown topics", () => {
  // 1. Overview
  const overview = runBin(MINI_BIN, ["help"]);
  assert.equal(overview.status, 0, overview.stderr);
  assert.match(overview.stdout, /Usage: mini help \[TOPIC\]/);
  assert.match(overview.stdout, /Commands:/);
  assert.match(overview.stdout, /Guides \(docs\/\*\.md\):/);

  // 2. CLI subcommand (both `mini help` and standalone `mini-help`)
  const cmd = runBin(MINI_BIN, ["help", "compile"]);
  assert.equal(cmd.status, 0, cmd.stderr);
  assert.match(cmd.stdout, /command: compile/);
  assert.match(cmd.stdout, /docs\/compiler\.md/);
  const cmdAlias = runBin(MINI_HELP_BIN, ["compile"]);
  assert.equal(cmdAlias.status, 0, cmdAlias.stderr);
  assert.equal(cmdAlias.stdout, cmd.stdout);

  // 3. Maintained doc guide overview + `#section` extraction
  const guide = runBin(MINI_BIN, ["help", "parameter-passing"]);
  assert.equal(guide.status, 0, guide.stderr);
  assert.match(guide.stdout, /Parameter passing contract/);
  assert.match(guide.stdout, /Accepted rule/);

  const section = runBin(MINI_BIN, ["help", "parameter-passing#accepted-rule"]);
  assert.equal(section.status, 0, section.stderr);
  assert.match(section.stdout, /## Accepted rule/);
  assert.match(section.stdout, /source: docs\/parameter-passing\.md/);

  // 4. Stdlib symbol & module via shared metadata
  const sym = runBin(MINI_BIN, ["help", "list.join"]);
  assert.equal(sym.status, 0, sym.stderr);
  assert.match(sym.stdout, /fn join\(\)/);
  assert.match(sym.stdout, /module: core\/list/);

  const mod = runBin(MINI_BIN, ["help", "core/list"]);
  assert.equal(mod.status, 0, mod.stderr);
  assert.match(mod.stdout, /^module core\/list/m);

  // 5. Unknown topic returns exit 1 with closest suggestions
  const missing = runBin(MINI_BIN, ["help", "list.j"]);
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /unknown topic: list\.j/);
  assert.match(missing.stderr, /Closest topics:.*list\.join/);
});

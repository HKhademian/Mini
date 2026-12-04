import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const REPO_ROOT = resolve(import.meta.dirname, "..");
const MINI_BIN = join(REPO_ROOT, "bin/mini");

function runMini(args: string[], cwd: string) {
  return spawnSync(process.execPath, [MINI_BIN, ...args], {
    cwd,
    encoding: "utf8",
  });
}

test("mini check warns on long, complex, and undocumented functions with configurable flags and mini.json", () => {
  const work = mkdtempSync(join(tmpdir(), "mini-lint-"));
  try {
    mkdirSync(join(work, "src"), { recursive: true });
    const bodyLines: string[] = [];
    for (let i = 0; i < 105; i++) {
      bodyLines.push(`    x = x + ${i};`);
    }
    const longSource = [
      "fn oversized(n) {",
      "    x := n;",
      ...bodyLines,
      "    return x;",
      "}",
      "",
    ].join("\n");
    const longFile = join(work, "src/long.mini");
    writeFileSync(longFile, longSource, "utf8");

    // 1. Default mini check thresholds (60 lines / 350 symbols) warn on oversized().
    const defRes = runMini(["check", longFile], work);
    assert.equal(defRes.status, 0, defRes.stderr);
    assert.match(defRes.stderr, /warning: function 'oversized' is too long \(109 lines, max 60\)/);
    assert.match(defRes.stderr, /warning: function 'oversized' is too complex \(\d+ symbols, max 350\)/);

    // 2. --max-fn-lines=0 --max-fn-symbols=0 disables both warnings.
    const offRes = runMini(["check", "--max-fn-lines=0", "--max-fn-symbols=0", longFile], work);
    assert.equal(offRes.status, 0);
    assert.equal(offRes.stderr, "");

    // 3. --warn-undocumented + --deny-warnings fails with exit status 1.
    const shortFile = join(work, "src/short.mini");
    writeFileSync(shortFile, "fn tiny(a) {\n    return a + 1;\n}\n", "utf8");
    const undocRes = runMini(["check", "--warn-undocumented", "--deny-warnings", shortFile], work);
    assert.equal(undocRes.status, 1);
    assert.match(undocRes.stderr, /warning: function 'tiny' is missing a \/\/\/ doc comment/);

    // 4. Custom --max-fn-lines and --max-fn-symbols thresholds on mini compile --check.
    const compRes = runMini(["compile", "--check", "--max-fn-lines", "2", "--max-fn-symbols", "5", shortFile], work);
    assert.equal(compRes.status, 0, compRes.stderr);
    assert.match(compRes.stderr, /warning: function 'tiny' is too long \(3 lines, max 2\)/);
    assert.match(compRes.stderr, /warning: function 'tiny' is too complex \(\d+ symbols, max 5\)/);

    // 5. Structural & style metrics: nesting depth (ok 4, warns 5), branch complexity, params,
    //    line chars (>100), line symbols (>20), file lines, and top-level declarations.
    const styleFile = join(work, "src/style.mini");
    const styleSource = [
      "/// Deep nesting (depth 5) + 7 params + high branch complexity + long/dense line.",
      "fn messy(a, b, c, d, e, f, g) {",
      "    if a && b && c && d && e && f && g {",
      "        if a || b || c || d || e || f || g {",
      "            if a {",
      "                if b {",
      "                    if c {",
      "                        very_long_variable_name := a + b + c + d + e + f + g + a + b + c + d + e + f + g + a + b + c;",
      "                        return very_long_variable_name;",
      "                    }",
      "                }",
      "            }",
      "        }",
      "    }",
      "    return 0;",
      "}",
      "/// Depth 4 with else-if chain must pass default max_fn_depth=4.",
      "fn depth_four(a, b, c, d) {",
      "    if a {",
      "        if b {",
      "            if c {",
      "                if d {",
      "                    return 1;",
      "                } else if a {",
      "                    return 2;",
      "                }",
      "            }",
      "        }",
      "    }",
      "    return 0;",
      "}",
      "",
    ].join("\n");
    writeFileSync(styleFile, styleSource, "utf8");
    const styleRes = runMini(["check", "--max-file-lines=10", "--max-file-decls=1", styleFile], work);
    assert.equal(styleRes.status, 0, styleRes.stderr);
    assert.match(styleRes.stderr, /warning: file is too long \(\d+ lines, max 10\)/);
    assert.match(styleRes.stderr, /warning: file has too many top-level declarations \(2, max 1\)/);
    assert.match(styleRes.stderr, /warning: function 'messy' has too many parameters \(7, max 6\)/);
    assert.match(styleRes.stderr, /warning: function 'messy' is nested too deeply \(depth 5, max 4\)/);
    assert.match(styleRes.stderr, /warning: function 'messy' has high branch complexity \(\d+, max 15\)/);
    assert.match(styleRes.stderr, /warning: line is too long \(\d+ chars, max 100\)/);
    assert.match(styleRes.stderr, /warning: line has too many symbols \(\d+, max 20\)/);
    assert.doesNotMatch(styleRes.stderr, /function 'depth_four' is nested too deeply/);

    // 5b. Unsorted imports warn by default in mini check and can be disabled with --no-sort-imports.
    const impFile = join(work, "src/imports.mini");
    writeFileSync(
      impFile,
      [
        'str := import "core/text";',
        'io := import "core/io";',
        'io.write_line(str.trim(" hi "));',
        "",
      ].join("\n"),
      "utf8",
    );
    const impRes = runMini(["check", impFile], work);
    assert.equal(impRes.status, 0, impRes.stderr);
    assert.match(impRes.stderr, /warning: imports are not sorted/);
    const impOffRes = runMini(["check", "--no-sort-imports", impFile], work);
    assert.equal(impOffRes.status, 0, impOffRes.stderr);
    assert.doesNotMatch(impOffRes.stderr, /imports are not sorted/);

    // 6. mini.json "lint" settings override defaults and CLI flags override mini.json.
    writeFileSync(
      join(work, "mini.json"),
      JSON.stringify(
        {
          name: "lint-demo",
          entry: "src/short.mini",
          lint: { max_fn_lines: 2, max_fn_symbols: 100, undocumented: true },
        },
        null,
        2,
      ),
      "utf8",
    );
    const mfRes = runMini(["check", shortFile], work);
    assert.equal(mfRes.status, 0, mfRes.stderr);
    assert.match(mfRes.stderr, /warning: function 'tiny' is missing a \/\/\/ doc comment/);
    assert.match(mfRes.stderr, /warning: function 'tiny' is too long \(3 lines, max 2\)/);

    // CLI --max-fn-lines 10 overrides mini.json's 2-line limit.
    const overrideRes = runMini(["check", "--max-fn-lines", "10", shortFile], work);
    assert.equal(overrideRes.status, 0, overrideRes.stderr);
    assert.doesNotMatch(overrideRes.stderr, /is too long/);
    assert.match(overrideRes.stderr, /is missing a \/\/\/ doc comment/);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
});

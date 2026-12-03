import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, posix } from "node:path";
import { test } from "node:test";
import { loadResourceIndex, resolveMiniUri } from "../site/mini-uri.ts";

const root = join(import.meta.dirname, "..");

function runDocsTool(args: readonly string[]): { readonly status: number; readonly stdout: string; readonly stderr: string } {
    const result = spawnSync(process.execPath, [join(root, "dist", "docs.js"), ...args], {
        cwd: root,
        encoding: "utf8",
    });
    assert.equal(result.error, undefined);
    return {
        status: result.status ?? 1,
        stdout: result.stdout,
        stderr: result.stderr,
    };
}

function collectHtmlFiles(dir: string, prefix = ""): string[] {
    const out: string[] = [];
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const rel = prefix === "" ? entry.name : `${prefix}/${entry.name}`;
        if (entry.isDirectory()) {
            out.push(...collectHtmlFiles(join(dir, entry.name), rel));
        } else if (entry.isFile() && entry.name.endsWith(".html")) {
            out.push(rel);
        }
    }
    return out.sort();
}

test("offline mini:// link checker accepts valid docs, headings, and play links and rejects bad ones", () => {
    const work = mkdtempSync(join(tmpdir(), "mini-links-test-"));
    try {
        const goodPath = join(work, "good.md");
        writeFileSync(
            goodPath,
            [
                "# Good links",
                "See [language](mini://docs/language#accepted-form-intrinsic-declarations) and [alt](mini:/docs/compiler).",
                "Try [fib](mini://play/fibonacci) or [playground](mini://play).",
                "Inline code `mini://docs/../bad` is not a link.",
                "```markdown",
                "[in fence](mini://docs/missing)",
                "```",
            ].join("\n"),
        );
        const good = runDocsTool(["check-links", goodPath, "--root", root]);
        assert.equal(good.status, 0, good.stderr);

        const badCases: readonly (readonly [string, string])[] = [
            ["[empty](mini://)", "missing namespace"],
            ["[scheme](mini:docs/language)", "invalid mini URI scheme"],
            ["[traversal](mini://docs/../README)", "traversal"],
            ["[dot](mini://docs/./language)", "traversal"],
            ["[missing-doc](mini://docs/no-such-doc)", "unknown docs target"],
            ["[missing-frag](mini://docs/language#no-such-heading)", "unknown heading fragment"],
            ["[missing-play](mini://play/no-such-sample)", "unknown play sample"],
            ["[double-hash](mini://docs/language#a#b)", "multiple fragments"],
        ];
        for (const [snippet, expected] of badCases) {
            const badPath = join(work, "bad.md");
            writeFileSync(badPath, `# Test\n\nLine three ${snippet}\n`);
            const res = runDocsTool(["check-links", badPath, "--root", root]);
            assert.notEqual(res.status, 0, `expected failure for ${snippet}`);
            assert.ok(res.stderr.includes(":3:"), `expected line 3 in ${res.stderr}`);
            assert.ok(res.stderr.toLowerCase().includes(expected.toLowerCase()), `expected '${expected}' in ${res.stderr}`);
        }
    } finally {
        rmSync(work, { recursive: true, force: true });
    }
});

test("site build publishes /docs/ and emits valid relative links for both / and /Mini/ roots", () => {
    const built = spawnSync(process.execPath, [join(root, "site", "build.ts")], {
        cwd: root,
        encoding: "utf8",
    });
    assert.equal(built.status, 0, built.stderr);

    const siteDir = join(root, "dist", "site");
    assert.ok(existsSync(join(siteDir, "index.html")));
    assert.ok(existsSync(join(siteDir, "docs", "index.html")));
    assert.ok(existsSync(join(siteDir, "docs", "language.html")));

    const index = loadResourceIndex(root);
    assert.equal(
        resolveMiniUri(index, "mini://docs/language#accepted-form-intrinsic-declarations", "index.html"),
        "./docs/language.html#accepted-form-intrinsic-declarations",
    );
    assert.equal(
        resolveMiniUri(index, "mini://play/fibonacci", "docs/language.html"),
        "../playground/?sample=fibonacci",
    );

    const htmlFiles = collectHtmlFiles(siteDir);
    const idsByFile = new Map<string, Set<string>>();
    for (const rel of htmlFiles) {
        const html = readFileSync(join(siteDir, rel), "utf8");
        const ids = new Set<string>();
        for (const match of html.matchAll(/\bid="([^"]+)"/g)) {
            if (match[1] !== undefined) ids.add(match[1]);
        }
        idsByFile.set(rel, ids);
    }

    for (const mountPrefix of ["/", "/Mini/"]) {
        for (const rel of htmlFiles) {
            const html = readFileSync(join(siteDir, rel), "utf8");
            const pageUrl = new URL(rel, `https://example.test${mountPrefix}`);
            for (const match of html.matchAll(/\bhref="([^"]+)"/g)) {
                const href = match[1];
                if (href === undefined || href === "" || href.startsWith("https://") || href.startsWith("http://") || href.startsWith("mailto:")) {
                    continue;
                }
                assert.ok(!href.startsWith("/"), `root-absolute link ${href} in ${rel} would break /Mini/ hosting`);
                const resolved = new URL(href, pageUrl);
                assert.ok(
                    resolved.pathname.startsWith(mountPrefix),
                    `link ${href} in ${rel} escaped ${mountPrefix} to ${resolved.pathname}`,
                );
                let targetRel = resolved.pathname.slice(mountPrefix.length);
                if (targetRel === "" || targetRel.endsWith("/")) {
                    targetRel += "index.html";
                }
                targetRel = posix.normalize(targetRel);
                assert.ok(
                    existsSync(join(siteDir, targetRel)),
                    `broken relative link ${href} -> ${targetRel} in ${rel} (mount ${mountPrefix})`,
                );
                if (resolved.hash !== "" && targetRel.endsWith(".html")) {
                    const fragment = decodeURIComponent(resolved.hash.slice(1));
                    const targetIds = idsByFile.get(targetRel);
                    assert.ok(
                        targetIds !== undefined && targetIds.has(fragment),
                        `missing anchor #${fragment} in ${targetRel} referenced by ${rel}`,
                    );
                }
            }
        }
    }
});

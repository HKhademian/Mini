import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, posix } from "node:path";
import { test } from "node:test";
import { loadResourceIndex, resolveMiniUri } from "../site/mini-uri.ts";
import { decodeSharePayload, encodeSharePayload, encodeShareRaw } from "../site/share.js";

const root = join(import.meta.dirname, "..");

function runDocsTool(args: readonly string[]): { readonly status: number; readonly stdout: string; readonly stderr: string } {
    const result = spawnSync(process.execPath, [join(root, "dist", "site-docs.js"), ...args], {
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

test("site build publishes /docs/ and emits valid relative links for both / and /Mini/ roots", async () => {
    const built = spawnSync(process.execPath, [join(root, "site", "build.ts")], {
        cwd: root,
        encoding: "utf8",
    });
    assert.equal(built.status, 0, built.stderr);

    const siteDir = join(root, "dist", "site");
    assert.ok(existsSync(join(siteDir, "index.html")));
    assert.ok(existsSync(join(siteDir, "docs", "index.html")));
    assert.ok(existsSync(join(siteDir, "docs", "language.html")));
    assert.ok(existsSync(join(siteDir, "modules", "index.html")));
    assert.ok(existsSync(join(siteDir, "modules", "core", "list.html")));
    assert.ok(existsSync(join(siteDir, "modules", "extra", "canvas.html")));
    assert.ok(existsSync(join(siteDir, "brand", "name.html")));
    assert.ok(existsSync(join(siteDir, "search.json")));
    assert.ok(existsSync(join(siteDir, "playground", "snippets.json")));

    // Check public-only browser imports manifest (no compiler/ or tools/ internals).
    const importsJs = readFileSync(join(siteDir, "playground", "imports.js"), "utf8");
    assert.ok(importsJs.includes('"libs/core/list.mini"'));
    assert.ok(importsJs.includes('"libs/extra/canvas.mini"'));
    assert.ok(!importsJs.includes('"libs/mini/'));
    assert.ok(!importsJs.includes('"libs/compiler/'));
    assert.ok(!importsJs.includes('"libs/tools/'));

    // Check /modules/core/list.html Stage 1 metadata & bidirectional crosslinks.
    const listModHtml = readFileSync(join(siteDir, "modules", "core", "list.html"), "utf8");
    assert.ok(listModHtml.includes('id="new"'));
    assert.ok(listModHtml.includes("hard #intrinsic"));
    assert.ok(listModHtml.includes("soft #intrinsic"));
    assert.ok(listModHtml.includes("Used in Samples &amp; Docs"));

    // Check search.json & snippets.json contents.
    const searchItems = JSON.parse(readFileSync(join(siteDir, "search.json"), "utf8")) as { readonly kind: string }[];
    assert.ok(searchItems.some((i) => i.kind === "doc"));
    assert.ok(searchItems.some((i) => i.kind === "module"));
    assert.ok(searchItems.some((i) => i.kind === "symbol"));
    assert.ok(searchItems.some((i) => i.kind === "sample"));
    const snippets = JSON.parse(readFileSync(join(siteDir, "playground", "snippets.json"), "utf8")) as Record<string, unknown>;
    assert.ok(Object.keys(snippets).length > 0);

    // Check extended Phase 2 mini:// namespaces.
    const index = loadResourceIndex(root);
    assert.equal(
        resolveMiniUri(index, "mini://docs/language#accepted-form-intrinsic-declarations", "index.html"),
        "./docs/language.html#accepted-form-intrinsic-declarations",
    );
    assert.equal(
        resolveMiniUri(index, "mini://play/fibonacci", "docs/language.html"),
        "../playground/?sample=fibonacci",
    );
    assert.equal(
        resolveMiniUri(index, "mini://module/core/list#join", "docs/language.html"),
        "../modules/core/list.html#join",
    );
    assert.equal(
        resolveMiniUri(index, "mini://tool/format", "index.html"),
        "./docs/tooling.html#mini-format--mini-fmt",
    );
    assert.equal(
        resolveMiniUri(index, "mini://brand/name#decision", "index.html"),
        "./brand/name.html#decision",
    );
    assert.ok(
        resolveMiniUri(index, "mini://repo/config/versions.json", "index.html", "https://example.test/repo", "abc123")
            .endsWith("/blob/abc123/config/versions.json"),
    );
    assert.throws(() => resolveMiniUri(index, "mini://module/core/list#no_such_symbol", "index.html"));
    assert.throws(() => resolveMiniUri(index, "mini://tool/no-such-tool", "index.html"));
    assert.throws(() => resolveMiniUri(index, "mini://repo/does-not-exist.txt", "index.html"));

    // Verify deterministic double-build hashes.
    const snapshotHashes = (dir: string, prefix = ""): Map<string, string> => {
        const out = new Map<string, string>();
        for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
            const rel = prefix === "" ? entry.name : `${prefix}/${entry.name}`;
            const full = join(dir, entry.name);
            if (entry.isDirectory()) {
                for (const [k, v] of snapshotHashes(full, rel)) out.set(k, v);
            } else {
                out.set(rel, createHash("sha256").update(readFileSync(full)).digest("hex"));
            }
        }
        return out;
    };
    const firstBuild = snapshotHashes(siteDir);
    const rebuilt = spawnSync(process.execPath, [join(root, "site", "build.ts")], {
        cwd: root,
        encoding: "utf8",
    });
    assert.equal(rebuilt.status, 0, rebuilt.stderr);
    const secondBuild = snapshotHashes(siteDir);
    assert.deepEqual([...secondBuild.entries()], [...firstBuild.entries()], "site build must be byte-for-byte deterministic");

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
                    if (targetRel === "playground/index.html" && fragment.startsWith("share=")) {
                        const decoded = await decodeSharePayload(fragment.slice(6));
                        assert.ok(decoded.source.length > 0, `empty share payload in ${rel}`);
                    } else {
                        const targetIds = idsByFile.get(targetRel);
                        assert.ok(
                            targetIds !== undefined && targetIds.has(fragment),
                            `missing anchor #${fragment} in ${targetRel} referenced by ${rel}`,
                        );
                    }
                }
            }
        }
    }
});

test("stateless #share=<payload> codec round-trips raw (v1r.) and deflate-raw (v1z.) payloads", async () => {
    const small = { source: 'io_write("hi");\n', title: "Small", stdin: "in", args: ["a", "b"] };
    const raw = encodeShareRaw(small);
    assert.ok(raw.startsWith("v1r."));
    const decodedRaw = await decodeSharePayload(raw);
    assert.equal(decodedRaw.source, small.source);
    assert.equal(decodedRaw.title, "Small");
    assert.equal(decodedRaw.stdin, "in");
    assert.deepEqual(decodedRaw.args, ["a", "b"]);

    const large = {
        source: 'io := import "core/io";\n' + 'io.write("hello world from mini share codec\\n");\n'.repeat(20),
        title: "Compressed",
    };
    const compressed = await encodeSharePayload(large);
    assert.ok(compressed.startsWith("v1z."), `expected v1z. prefix, got ${compressed.slice(0, 8)}`);
    const decodedZip = await decodeSharePayload(compressed);
    assert.equal(decodedZip.source, large.source);
    assert.equal(decodedZip.title, "Compressed");

    await assert.rejects(() => decodeSharePayload("v2r.abc"));
    await assert.rejects(() => decodeSharePayload("v1r.not!valid!"));
});

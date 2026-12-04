/// Consume Mini-built resource and Stage 1 module indexes and rewrite canonical mini:// links.
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join, posix } from "node:path";

export type IndexedHeading = {
    readonly level: number;
    readonly text: string;
    readonly slug: string;
    readonly line: number;
};

export type IndexedDoc = {
    readonly slug: string;
    readonly source_path: string;
    readonly route: string;
    readonly title: string;
    readonly headings: readonly IndexedHeading[];
};

export type IndexedSample = {
    readonly id: string;
    readonly group: string;
    readonly label: string;
    readonly file: string;
    readonly status: string;
    readonly route: string;
};

export type IndexedTool = {
    readonly name: string;
    readonly source_path: string;
    readonly route: string;
    readonly fragment: string;
    readonly title: string;
};

export type IndexedSnippet = {
    readonly id: string;
    readonly source_path: string;
    readonly line: number;
    readonly route: string;
};

export type ModuleDecl = {
    readonly kind: "function" | "variable";
    readonly name: string;
    readonly parameters: readonly string[];
    readonly intrinsic_kind: "none" | "hard" | "soft";
    readonly signature: string;
    readonly doc: readonly string[];
    readonly line: number;
    readonly column: number;
    readonly start: number;
    readonly end: number;
};

export type IndexedModule = {
    readonly logical_path: string;
    readonly group: string;
    readonly source_path: string;
    readonly route: string;
    readonly doc: readonly string[];
    readonly imports: readonly string[];
    readonly declarations: readonly ModuleDecl[];
};

export type ResourceIndex = {
    readonly root: string;
    readonly docs: ReadonlyMap<string, IndexedDoc>;
    readonly docOrder: readonly string[];
    readonly docBySource: ReadonlyMap<string, IndexedDoc>;
    readonly brandDocs: ReadonlyMap<string, IndexedDoc>;
    readonly brandOrder: readonly string[];
    readonly brandAssets: ReadonlyMap<string, { readonly name: string; readonly source_path: string; readonly route: string }>;
    readonly samples: ReadonlyMap<string, IndexedSample>;
    readonly sampleOrder: readonly string[];
    readonly tools: ReadonlyMap<string, IndexedTool>;
    readonly snippets: ReadonlyMap<string, IndexedSnippet>;
    readonly modules: ReadonlyMap<string, IndexedModule>;
    readonly moduleOrder: readonly string[];
};

type RawResourceIndex = {
    readonly docs: readonly IndexedDoc[];
    readonly samples: readonly IndexedSample[];
    readonly brand_docs?: readonly IndexedDoc[];
    readonly brand_assets?: Readonly<Record<string, { readonly name: string; readonly source_path: string; readonly route: string }>>;
    readonly tools?: readonly IndexedTool[];
    readonly snippets?: readonly IndexedSnippet[];
};

type RawModuleExport = {
    readonly ast_schema_version: string;
    readonly modules: readonly IndexedModule[];
};

/// Load the shared resource index (dist/site-docs.js index) and module metadata (dist/compile.js --export-docs).
export function loadResourceIndex(root: string): ResourceIndex {
    const docsTool = join(root, "dist", "site-docs.js");
    const docsRes = spawnSync(process.execPath, [docsTool, "index", root], {
        cwd: root,
        encoding: "utf8",
        maxBuffer: 16 * 1024 * 1024,
    });
    if (docsRes.error !== undefined) throw docsRes.error;
    if (docsRes.status !== 0) {
        throw new Error(`dist/site-docs.js index failed: ${docsRes.stderr.trim()}`);
    }
    const raw = JSON.parse(docsRes.stdout) as RawResourceIndex;

    const docs = new Map<string, IndexedDoc>();
    const docOrder: string[] = [];
    const docBySource = new Map<string, IndexedDoc>();
    for (const doc of raw.docs) {
        docs.set(doc.slug, doc);
        docOrder.push(doc.slug);
        docBySource.set(doc.source_path, doc);
    }

    const brandDocs = new Map<string, IndexedDoc>();
    const brandOrder: string[] = [];
    for (const bdoc of raw.brand_docs ?? []) {
        brandDocs.set(bdoc.slug, bdoc);
        brandOrder.push(bdoc.slug);
        docBySource.set(bdoc.source_path, bdoc);
    }
    const brandAssets = new Map<string, { readonly name: string; readonly source_path: string; readonly route: string }>();
    for (const [key, value] of Object.entries(raw.brand_assets ?? {})) {
        brandAssets.set(key, value);
    }

    const samples = new Map<string, IndexedSample>();
    const sampleOrder: string[] = [];
    for (const sample of raw.samples) {
        samples.set(sample.id, sample);
        sampleOrder.push(sample.id);
    }

    const tools = new Map<string, IndexedTool>();
    for (const tool of raw.tools ?? []) {
        tools.set(tool.name, tool);
    }

    const snippets = new Map<string, IndexedSnippet>();
    for (const snip of raw.snippets ?? []) {
        snippets.set(snip.id, snip);
    }

    const modules = new Map<string, IndexedModule>();
    const moduleOrder: string[] = [];
    const compilerTool = join(root, "dist", "compile.js");
    if (existsSync(compilerTool)) {
        const modRes = spawnSync(process.execPath, [compilerTool, "--export-docs", "--root", root], {
            cwd: root,
            encoding: "utf8",
            maxBuffer: 16 * 1024 * 1024,
        });
        if (modRes.error !== undefined) throw modRes.error;
        if (modRes.status !== 0) {
            throw new Error(`dist/compile.js --export-docs failed: ${modRes.stderr.trim()}`);
        }
        const exported = JSON.parse(modRes.stdout) as RawModuleExport;
        for (const mod of exported.modules) {
            modules.set(mod.logical_path, mod);
            moduleOrder.push(mod.logical_path);
        }
    }

    return {
        root,
        docs,
        docOrder,
        docBySource,
        brandDocs,
        brandOrder,
        brandAssets,
        samples,
        sampleOrder,
        tools,
        snippets,
        modules,
        moduleOrder,
    };
}

/// Compute a relative POSIX URL from one site page route to another route and optional fragment.
export function relativeSiteUrl(fromRoute: string, toRoute: string, fragment = ""): string {
    if (fromRoute === toRoute && fragment !== "") {
        return `#${fragment}`;
    }
    const queryIndex = toRoute.indexOf("?");
    const query = queryIndex >= 0 ? toRoute.slice(queryIndex) : "";
    let targetPath = queryIndex >= 0 ? toRoute.slice(0, queryIndex) : toRoute;
    if (targetPath.startsWith("/")) {
        targetPath = targetPath.slice(1);
    }
    const fromClean = fromRoute.includes("?") ? fromRoute.slice(0, fromRoute.indexOf("?")) : fromRoute;
    const fromDir = posix.dirname(fromClean.startsWith("/") ? fromClean.slice(1) : fromClean);
    const fromSegments = fromDir === "." || fromDir === "" ? [] : fromDir.split("/");
    const toParts = targetPath.split("/");
    const last = toParts.pop() ?? "";
    const fileName = last === "index.html" ? "" : last;
    const toSegments = toParts.filter((segment) => segment !== "" && segment !== ".");
    let common = 0;
    while (
        common < fromSegments.length
        && common < toSegments.length
        && fromSegments[common] === toSegments[common]
    ) {
        common += 1;
    }
    const relParts: string[] = [];
    for (let i = common; i < fromSegments.length; i += 1) {
        relParts.push("..");
    }
    for (let i = common; i < toSegments.length; i += 1) {
        const part = toSegments[i];
        if (part !== undefined) {
            relParts.push(part);
        }
    }
    const joined = relParts.join("/");
    let url: string;
    if (joined === "") {
        url = fileName === "" ? "./" : `./${fileName}`;
    } else {
        url = fileName === "" ? `${joined}/` : `${joined}/${fileName}`;
        if (!url.startsWith(".")) {
            url = `./${url}`;
        }
    }
    if (query !== "") {
        url += query;
    }
    if (fragment !== "") {
        url += `#${fragment}`;
    }
    return url;
}

/// Resolve a canonical mini:// or alternate mini:/ URI to a site-relative or commit-pinned URL.
export function resolveMiniUri(
    index: ResourceIndex,
    rawUri: string,
    fromRoute: string,
    repoUrl = "",
    sourceCommit = "",
): string {
    if (/[\s\\?]/.test(rawUri)) {
        throw new Error(`invalid character in mini URI: ${rawUri}`);
    }
    let rest: string;
    if (rawUri.startsWith("mini://")) {
        rest = rawUri.slice(7);
    } else if (rawUri.startsWith("mini:/")) {
        rest = rawUri.slice(6);
        if (rest.startsWith("/")) {
            throw new Error(`ambiguous leading slash in mini URI: ${rawUri}`);
        }
    } else {
        throw new Error(`invalid mini URI scheme: ${rawUri}`);
    }
    let fragment = "";
    const hashIndex = rest.indexOf("#");
    if (hashIndex >= 0) {
        fragment = rest.slice(hashIndex + 1);
        rest = rest.slice(0, hashIndex);
        if (fragment === "" || fragment.includes("#")) {
            throw new Error(`invalid fragment in mini URI: ${rawUri}`);
        }
    }
    if (rest === "" || rest.endsWith("/")) {
        throw new Error(`invalid target path in mini URI: ${rawUri}`);
    }
    const segments = rest.split("/");
    for (const segment of segments) {
        const lower = segment.toLowerCase();
        if (
            segment === ""
            || segment === "."
            || segment === ".."
            || lower.includes("%2e")
            || lower.includes("%2f")
            || lower.includes("%5c")
        ) {
            throw new Error(`invalid or traversal path segment in mini URI: ${rawUri}`);
        }
    }
    const namespace = segments[0];
    const resPath = segments.slice(1).join("/");

    if (namespace === "docs") {
        if (resPath === "") {
            if (fragment !== "") throw new Error(`docs index does not accept a fragment: ${rawUri}`);
            return relativeSiteUrl(fromRoute, "docs/index.html");
        }
        const doc = index.docs.get(resPath);
        if (doc === undefined) throw new Error(`unknown docs target: ${resPath}`);
        if (fragment !== "" && !doc.headings.some((heading) => heading.slug === fragment)) {
            throw new Error(`unknown heading fragment #${fragment} in ${doc.source_path}`);
        }
        return relativeSiteUrl(fromRoute, doc.route, fragment);
    }

    if (namespace === "play") {
        if (resPath === "") {
            if (fragment !== "") throw new Error(`playground index does not accept a fragment: ${rawUri}`);
            return relativeSiteUrl(fromRoute, "playground/index.html");
        }
        if (resPath === "share") {
            if (!fragment.startsWith("v1r.") && !fragment.startsWith("v1z.")) {
                throw new Error(`play/share requires a v1r./v1z. fragment: ${rawUri}`);
            }
            return relativeSiteUrl(fromRoute, "playground/index.html", `share=${fragment}`);
        }
        if (resPath.startsWith("snippet/")) {
            if (fragment !== "") throw new Error(`play/snippet does not accept a fragment: ${rawUri}`);
            const sid = resPath.slice(8);
            const snip = index.snippets.get(sid);
            if (snip === undefined) throw new Error(`unknown play snippet: ${sid}`);
            return relativeSiteUrl(fromRoute, snip.route);
        }
        if (fragment !== "") throw new Error(`play catalog link does not accept a fragment: ${rawUri}`);
        const sample = index.samples.get(resPath);
        if (sample === undefined) throw new Error(`unknown play sample: ${resPath}`);
        if (sample.status !== "") throw new Error(`play sample is not browser-runnable (${sample.status}): ${resPath}`);
        return relativeSiteUrl(fromRoute, sample.route);
    }

    if (namespace === "tool") {
        if (resPath === "" || fragment !== "") throw new Error(`invalid tool URI: ${rawUri}`);
        const tool = index.tools.get(resPath);
        if (tool === undefined) throw new Error(`unknown tool command: ${resPath}`);
        return relativeSiteUrl(fromRoute, tool.route, tool.fragment);
    }

    if (namespace === "brand") {
        if (resPath === "") throw new Error(`brand URI requires a target: ${rawUri}`);
        const bdoc = index.brandDocs.get(resPath);
        if (bdoc !== undefined) {
            if (fragment !== "" && !bdoc.headings.some((h) => h.slug === fragment)) {
                throw new Error(`unknown heading fragment #${fragment} in ${bdoc.source_path}`);
            }
            return relativeSiteUrl(fromRoute, bdoc.route, fragment);
        }
        const asset = index.brandAssets.get(resPath);
        if (asset !== undefined) {
            if (fragment !== "") throw new Error(`brand asset does not accept a fragment: ${rawUri}`);
            return relativeSiteUrl(fromRoute, asset.route);
        }
        throw new Error(`unknown brand target: ${resPath}`);
    }

    if (namespace === "repo") {
        if (resPath === "") throw new Error(`repo URI requires a file path: ${rawUri}`);
        if (!existsSync(join(index.root, resPath))) {
            throw new Error(`unknown repo path: ${resPath}`);
        }
        const suffix = fragment !== "" ? `#${fragment}` : "";
        if (repoUrl !== "" && sourceCommit !== "") {
            return `${repoUrl}/blob/${sourceCommit}/${resPath}${suffix}`;
        }
        return `${resPath}${suffix}`;
    }

    if (namespace === "module") {
        if (resPath === "") {
            if (fragment !== "") throw new Error(`module index does not accept a fragment: ${rawUri}`);
            return relativeSiteUrl(fromRoute, "modules/index.html");
        }
        const mod = index.modules.get(resPath);
        if (mod === undefined) throw new Error(`unknown module: ${resPath}`);
        if (fragment !== "" && !mod.declarations.some((d) => d.name === fragment)) {
            throw new Error(`unknown symbol #${fragment} in module ${resPath}`);
        }
        return relativeSiteUrl(fromRoute, mod.route, fragment);
    }

    throw new Error(`unsupported mini URI namespace: ${namespace ?? ""}`);
}

/// Rewrite one Markdown link target from sourceDocPath for a rendered HTML page at fromRoute.
export function resolveMarkdownHref(
    index: ResourceIndex,
    rawTarget: string,
    sourceDocPath: string,
    fromRoute: string,
    repoUrl: string,
    sourceCommit: string,
): string {
    const trimmed = rawTarget.trim();
    if (trimmed === "" || trimmed.startsWith("#")) {
        return trimmed;
    }
    if (trimmed.startsWith("mini:")) {
        return resolveMiniUri(index, trimmed, fromRoute, repoUrl, sourceCommit);
    }
    if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed)) {
        return trimmed;
    }
    const hashIndex = trimmed.indexOf("#");
    const pathPart = hashIndex >= 0 ? trimmed.slice(0, hashIndex) : trimmed;
    const fragment = hashIndex >= 0 ? trimmed.slice(hashIndex + 1) : "";
    const resolvedRepoPath = posix.normalize(posix.join(dirname(sourceDocPath).replaceAll("\\", "/"), pathPart));
    const indexedDoc = index.docBySource.get(resolvedRepoPath);
    if (indexedDoc !== undefined) {
        return relativeSiteUrl(fromRoute, indexedDoc.route, fragment);
    }
    for (const mod of index.modules.values()) {
        if (mod.source_path === resolvedRepoPath) {
            return relativeSiteUrl(fromRoute, mod.route, fragment);
        }
    }
    if (repoUrl !== "") {
        const suffix = fragment !== "" ? `#${fragment}` : "";
        return `${repoUrl}/blob/${sourceCommit}/${resolvedRepoPath}${suffix}`;
    }
    return trimmed;
}

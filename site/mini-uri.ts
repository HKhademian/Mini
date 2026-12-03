/// Consume the Mini-built resource index and rewrite canonical mini:// and local doc links.
import { spawnSync } from "node:child_process";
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

export type ResourceIndex = {
    readonly docs: ReadonlyMap<string, IndexedDoc>;
    readonly docOrder: readonly string[];
    readonly docBySource: ReadonlyMap<string, IndexedDoc>;
    readonly samples: ReadonlyMap<string, IndexedSample>;
    readonly sampleOrder: readonly string[];
};

type RawResourceIndex = {
    readonly docs: readonly IndexedDoc[];
    readonly samples: readonly IndexedSample[];
};

/// Load the shared resource index built by dist/docs.js from the repository root.
export function loadResourceIndex(root: string): ResourceIndex {
    const tool = join(root, "dist", "docs.js");
    const result = spawnSync(process.execPath, [tool, "index", root], {
        cwd: root,
        encoding: "utf8",
        maxBuffer: 16 * 1024 * 1024,
    });
    if (result.error !== undefined) {
        throw result.error;
    }
    if (result.status !== 0) {
        throw new Error(`dist/docs.js index failed: ${result.stderr.trim()}`);
    }
    const raw = JSON.parse(result.stdout) as RawResourceIndex;
    const docs = new Map<string, IndexedDoc>();
    const docOrder: string[] = [];
    const docBySource = new Map<string, IndexedDoc>();
    for (const doc of raw.docs) {
        docs.set(doc.slug, doc);
        docOrder.push(doc.slug);
        docBySource.set(doc.source_path, doc);
    }
    const samples = new Map<string, IndexedSample>();
    const sampleOrder: string[] = [];
    for (const sample of raw.samples) {
        samples.set(sample.id, sample);
        sampleOrder.push(sample.id);
    }
    return { docs, docOrder, docBySource, samples, sampleOrder };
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

/// Resolve a canonical mini:// or alternate mini:/ URI to a relative URL from fromRoute.
export function resolveMiniUri(index: ResourceIndex, rawUri: string, fromRoute: string): string {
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
            if (fragment !== "") {
                throw new Error(`docs index does not accept a fragment: ${rawUri}`);
            }
            return relativeSiteUrl(fromRoute, "docs/index.html");
        }
        const doc = index.docs.get(resPath);
        if (doc === undefined) {
            throw new Error(`unknown docs target: ${resPath}`);
        }
        if (fragment !== "" && !doc.headings.some((heading) => heading.slug === fragment)) {
            throw new Error(`unknown heading fragment #${fragment} in ${doc.source_path}`);
        }
        return relativeSiteUrl(fromRoute, doc.route, fragment);
    }
    if (namespace === "play") {
        if (resPath === "") {
            if (fragment !== "") {
                throw new Error(`playground index does not accept a fragment: ${rawUri}`);
            }
            return relativeSiteUrl(fromRoute, "playground/index.html");
        }
        if (fragment !== "") {
            throw new Error(`play catalog link does not accept a fragment: ${rawUri}`);
        }
        const sample = index.samples.get(resPath);
        if (sample === undefined) {
            throw new Error(`unknown play sample: ${resPath}`);
        }
        if (sample.status !== "") {
            throw new Error(`play sample is not browser-runnable (${sample.status}): ${resPath}`);
        }
        return relativeSiteUrl(fromRoute, sample.route);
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
        return resolveMiniUri(index, trimmed, fromRoute);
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
    if (repoUrl !== "") {
        const suffix = fragment !== "" ? `#${fragment}` : "";
        return `${repoUrl}/blob/${sourceCommit}/${resolvedRepoPath}${suffix}`;
    }
    return trimmed;
}

/// Client interactions for playable Mini code fences and static search across Docs & Modules.
import { encodeSharePayload } from "./share.js";

function findPlaygroundBase() {
    const script = document.querySelector("script[data-playground-base]");
    return script ? script.getAttribute("data-playground-base") || "../playground/" : "../playground/";
}

function findWorkerUrl() {
    const script = document.querySelector("script[data-worker-url]");
    return script ? script.getAttribute("data-worker-url") || "../playground/worker.js" : "../playground/worker.js";
}

function copyText(text, button, doneLabel) {
    const original = button.textContent;
    const finish = () => {
        button.textContent = doneLabel;
        setTimeout(() => { button.textContent = original; }, 1400);
    };
    if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(finish, finish);
    } else {
        finish();
    }
}

function initPlayableFences() {
    const playgroundBase = findPlaygroundBase();
    const workerUrl = findWorkerUrl();
    const blocks = document.querySelectorAll(".mini-fence");
    for (const block of blocks) {
        const sourceEl = block.querySelector("pre code");
        if (!sourceEl) continue;
        const source = block.getAttribute("data-source") || sourceEl.textContent || "";
        const copyBtn = block.querySelector('[data-action="copy"]');
        const shareBtn = block.querySelector('[data-action="share"]');
        const runBtn = block.querySelector('[data-action="run"]');
        const outputEl = block.querySelector(".fence-output");

        if (copyBtn) {
            copyBtn.addEventListener("click", () => copyText(source, copyBtn, "Copied"));
        }
        if (shareBtn) {
            shareBtn.addEventListener("click", async () => {
                const payload = await encodeSharePayload({ source, title: block.getAttribute("data-snippet-id") || "" });
                const url = new URL(`${playgroundBase}#share=${payload}`, location.href).href;
                copyText(url, shareBtn, "Link copied");
            });
        }
        if (runBtn && outputEl) {
            runBtn.addEventListener("click", () => {
                outputEl.hidden = false;
                outputEl.dataset.state = "running";
                outputEl.textContent = "Running…";
                const worker = new Worker(workerUrl, { type: "module" });
                let settled = false;
                const timer = setTimeout(() => {
                    if (settled) return;
                    settled = true;
                    worker.terminate();
                    outputEl.dataset.state = "error";
                    outputEl.textContent = "Timed out after 5 seconds.";
                }, 5000);
                worker.onmessage = (event) => {
                    if (settled) return;
                    settled = true;
                    clearTimeout(timer);
                    worker.terminate();
                    const data = event.data || {};
                    if (data.diagnostic) {
                        outputEl.dataset.state = "error";
                        outputEl.textContent = data.diagnostic;
                    } else {
                        outputEl.dataset.state = "ok";
                        const parts = [];
                        if (data.output) parts.push(data.output);
                        if (data.stderr) parts.push(data.stderr);
                        outputEl.textContent = parts.length > 0 ? parts.join("\n") : "(no output)";
                    }
                };
                worker.onerror = () => {
                    if (settled) return;
                    settled = true;
                    clearTimeout(timer);
                    worker.terminate();
                    outputEl.dataset.state = "error";
                    outputEl.textContent = "Worker failed to start.";
                };
                worker.postMessage({ source, stdin: "", args: [], title: "Doc snippet", portable: false, compileOnly: false });
            });
        }
    }
}

function initStaticSearch() {
    const input = document.getElementById("site-search-input");
    const resultsEl = document.getElementById("site-search-results");
    if (!input || !resultsEl) return;
    const searchUrl = input.getAttribute("data-search-url") || "../search.json";
    const routePrefix = input.getAttribute("data-root-prefix") || "../";
    let entries = null;

    async function ensureLoaded() {
        if (entries !== null) return entries;
        const response = await fetch(searchUrl);
        entries = response.ok ? await response.json() : [];
        return entries;
    }

    input.addEventListener("input", async () => {
        const query = input.value.trim().toLowerCase();
        if (query === "") {
            resultsEl.hidden = true;
            resultsEl.innerHTML = "";
            return;
        }
        const items = await ensureLoaded();
        const matches = items.filter((item) =>
            (item.title && item.title.toLowerCase().includes(query))
            || (item.subtitle && item.subtitle.toLowerCase().includes(query))
            || (item.keywords && item.keywords.toLowerCase().includes(query))
        ).slice(0, 20);
        resultsEl.hidden = false;
        if (matches.length === 0) {
            resultsEl.innerHTML = '<p class="search-empty">No matching docs, modules, or samples.</p>';
            return;
        }
        resultsEl.innerHTML = matches.map((item) => {
            const href = routePrefix + item.route;
            const kind = item.kind || "doc";
            return `<a class="search-item" href="${href}"><span class="badge">${kind}</span><strong>${item.title}</strong><span>${item.subtitle || ""}</span></a>`;
        }).join("");
    });
}

initPlayableFences();
initStaticSearch();

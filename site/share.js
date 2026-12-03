/// Versioned stateless URL-fragment share payload codec for Mini Playground & Docs.
/// Format:
///   v1r.<base64url(utf8(json))>         raw UTF-8 JSON
///   v1z.<base64url(deflate-raw(json))>  deflate-raw compressed UTF-8 JSON
/// Stored in URL fragment (#share=<payload>) so static hosts never see user source.

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

/// Encode a Uint8Array to URL-safe base64 without padding.
export function toBase64Url(bytes) {
    let binary = "";
    for (let i = 0; i < bytes.length; i += 1) {
        binary += String.fromCharCode(bytes[i]);
    }
    const base64 = typeof btoa === "function"
        ? btoa(binary)
        : Buffer.from(bytes).toString("base64");
    return base64.replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

/// Decode URL-safe base64 without padding into a Uint8Array.
export function fromBase64Url(text) {
    if (!/^[A-Za-z0-9_-]+$/.test(text)) {
        throw new Error("invalid base64url payload");
    }
    const padded = text.replaceAll("-", "+").replaceAll("_", "/") + "=".repeat((4 - (text.length % 4)) % 4);
    if (typeof atob === "function") {
        const binary = atob(padded);
        const bytes = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i += 1) {
            bytes[i] = binary.charCodeAt(i);
        }
        return bytes;
    }
    return new Uint8Array(Buffer.from(padded, "base64"));
}

/// Normalize a share payload object to the versioned v1 schema.
function normalizePayload(input) {
    if (typeof input !== "object" || input === null || typeof input.source !== "string") {
        throw new Error("share payload requires a string source");
    }
    const payload = { v: 1, source: input.source };
    if (typeof input.entry === "string" && input.entry !== "") payload.entry = input.entry;
    if (typeof input.files === "object" && input.files !== null && !Array.isArray(input.files)) payload.files = input.files;
    if (typeof input.stdin === "string" && input.stdin !== "") payload.stdin = input.stdin;
    if (Array.isArray(input.args) && input.args.length > 0) payload.args = input.args.map(String);
    if (typeof input.title === "string" && input.title !== "") payload.title = input.title;
    if (typeof input.mode === "string" && input.mode !== "") payload.mode = input.mode;
    return payload;
}

/// Synchronously encode a share payload using raw UTF-8 (`v1r.`).
export function encodeShareRaw(input) {
    const json = JSON.stringify(normalizePayload(input));
    return "v1r." + toBase64Url(textEncoder.encode(json));
}

/// Read all bytes from a ReadableStream.
async function readStreamBytes(stream) {
    const reader = stream.getReader();
    const chunks = [];
    let total = 0;
    while (true) {
        const step = await reader.read();
        if (step.done) break;
        chunks.push(step.value);
        total += step.value.length;
    }
    const merged = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
        merged.set(chunk, offset);
        offset += chunk.length;
    }
    return merged;
}

/// Encode a share payload, preferring deflate-raw (`v1z.`) when smaller and supported.
export async function encodeSharePayload(input) {
    const json = JSON.stringify(normalizePayload(input));
    const rawBytes = textEncoder.encode(json);
    const rawToken = "v1r." + toBase64Url(rawBytes);
    if (typeof CompressionStream === "function") {
        try {
            const cs = new CompressionStream("deflate-raw");
            const writer = cs.writable.getWriter();
            await writer.write(rawBytes);
            await writer.close();
            const compressed = await readStreamBytes(cs.readable);
            const zipToken = "v1z." + toBase64Url(compressed);
            return zipToken.length < rawToken.length ? zipToken : rawToken;
        } catch {
            return rawToken;
        }
    }
    return rawToken;
}

/// Decode a `v1r.` or `v1z.` share payload back into a normalized payload object.
export async function decodeSharePayload(token) {
    if (typeof token !== "string" || token.length < 5) {
        throw new Error("invalid share payload");
    }
    const prefix = token.slice(0, 4);
    const body = token.slice(4);
    let bytes;
    if (prefix === "v1r.") {
        bytes = fromBase64Url(body);
    } else if (prefix === "v1z.") {
        const compressed = fromBase64Url(body);
        if (typeof DecompressionStream !== "function") {
            throw new Error("deflate-raw decompression is unavailable in this environment");
        }
        const ds = new DecompressionStream("deflate-raw");
        const writer = ds.writable.getWriter();
        await writer.write(compressed);
        await writer.close();
        bytes = await readStreamBytes(ds.readable);
    } else {
        throw new Error("unsupported share payload version: " + prefix);
    }
    const parsed = JSON.parse(textDecoder.decode(bytes));
    if (typeof parsed !== "object" || parsed === null || parsed.v !== 1 || typeof parsed.source !== "string") {
        throw new Error("malformed share payload");
    }
    return normalizePayload(parsed);
}

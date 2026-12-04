import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { test } from 'node:test';
import { join } from 'node:path';
import { root } from './support.ts';

type Message = { jsonrpc?: string; id?: number | string; method?: string; result?: any; error?: { code: number; message: string }; params?: any };

class Client {
  readonly child: ChildProcessWithoutNullStreams;
  private buffer = Buffer.alloc(0);
  private queue: Message[] = [];
  private waiters: (() => void)[] = [];
  stderr = '';

  constructor() {
    this.child = spawn(process.execPath, [join(root, 'bin/mini-lang-server')], { cwd: root, stdio: ['pipe', 'pipe', 'pipe'] });
    this.child.stdout.on('data', (chunk: Buffer) => this.receive(chunk));
    this.child.stderr.on('data', (chunk: Buffer) => { this.stderr += chunk.toString(); });
  }

  private receive(chunk: Buffer): void {
    this.buffer = Buffer.concat([this.buffer, chunk]);
    while (true) {
      const headerEnd = this.buffer.indexOf('\r\n\r\n');
      if (headerEnd === -1) return;
      const header = this.buffer.subarray(0, headerEnd).toString('ascii');
      const match = /Content-Length: *(\d+)/i.exec(header);
      assert.ok(match, 'server frame needs Content-Length');
      const length = Number(match[1]);
      const start = headerEnd + 4;
      if (this.buffer.length < start + length) return;
      const body = this.buffer.subarray(start, start + length).toString('utf8');
      this.buffer = this.buffer.subarray(start + length);
      this.queue.push(JSON.parse(body) as Message);
      this.waiters.shift()?.();
    }
  }

  frame(message: Message): Buffer {
    const body = Buffer.from(JSON.stringify(message));
    return Buffer.concat([Buffer.from(`Content-Length: ${body.length}\r\n\r\n`), body]);
  }

  send(message: Message): void {
    this.child.stdin.write(this.frame(message));
  }

  write(bytes: Buffer): void {
    this.child.stdin.write(bytes);
  }

  async next(timeout = 10_000): Promise<Message> {
    if (this.queue.length > 0) return this.queue.shift()!;
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('timed out waiting for a server message; stderr: ' + this.stderr)), timeout);
      this.waiters.push(() => { clearTimeout(timer); resolve(); });
    });
    return this.queue.shift()!;
  }

  async close(): Promise<number> {
    this.child.stdin.end();
    return new Promise(resolve => this.child.on('exit', code => resolve(code ?? -1)));
  }

  kill(): void {
    this.child.kill();
  }
}

async function session(run: (client: Client) => Promise<void>): Promise<void> {
  const client = new Client();
  try {
    await run(client);
  } finally {
    if (client.child.exitCode === null) client.kill();
  }
}

const open = (uri: string, text: string, version = 1) => ({ method: 'textDocument/didOpen', params: { textDocument: { uri, languageId: 'mini', text, version } } });
const change = (uri: string, text: string, version: number) => ({ method: 'textDocument/didChange', params: { textDocument: { uri, version }, contentChanges: [{ text }] } });

test('initializes, shuts down, and exits cleanly', async () => {
  await session(async client => {
    client.send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { processId: null, rootUri: null, capabilities: {} } });
    const initialized = await client.next();
    assert.equal(initialized.id, 1);
    assert.equal(initialized.result.capabilities.textDocumentSync, 1);
    assert.equal(initialized.result.capabilities.documentFormattingProvider, true);
    assert.equal(initialized.result.capabilities.hoverProvider, true);
    assert.equal(initialized.result.capabilities.completionProvider.resolveProvider, false);
    assert.equal(initialized.result.capabilities.definitionProvider, true);
    assert.equal(initialized.result.serverInfo.name, 'mini-lang-server');
    const versions = JSON.parse(readFileSync(join(root, 'config/versions.json'), 'utf8'));
    assert.equal(initialized.result.serverInfo.version, `lsp-v${versions.group}-v${versions.lsp}`);
    client.send({ jsonrpc: '2.0', method: 'initialized', params: {} });
    client.send({ jsonrpc: '2.0', id: 2, method: 'shutdown' });
    assert.deepEqual((await client.next()).result, null);
    client.send({ jsonrpc: '2.0', method: 'exit' });
    assert.equal(await client.close(), 0);
  });
});

test('publishes diagnostics for unsaved text and clears them after a fix', async () => {
  await session(async client => {
    client.send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} });
    await client.next();
    client.send(open('file:///workspace/a.mini', 'value := ;\n', 1));
    const first = await client.next();
    assert.equal(first.method, 'textDocument/publishDiagnostics');
    assert.equal(first.params.uri, 'file:///workspace/a.mini');
    assert.equal(first.params.version, 1);
    assert.deepEqual(first.params.diagnostics[0].range, { start: { line: 0, character: 9 }, end: { line: 0, character: 10 } });
    assert.equal(first.params.diagnostics[0].severity, 1);
    assert.equal(first.params.diagnostics[0].source, 'mini');
    assert.equal(first.params.diagnostics[0].message, 'expected expression');

    client.send(change('file:///workspace/a.mini', 'value := 1;\n', 2));
    const second = await client.next();
    assert.equal(second.params.version, 2);
    assert.deepEqual(second.params.diagnostics, []);
  });
});

test('formats only valid documents and returns one whole-document edit', async () => {
  await session(async client => {
    client.send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} });
    await client.next();
    const uri = 'file:///workspace/format.mini';
    client.send(open(uri, 'value:=1;// keep\n', 1));
    await client.next();
    client.send({ jsonrpc: '2.0', id: 2, method: 'textDocument/formatting', params: { textDocument: { uri }, options: { tabSize: 2, insertSpaces: true } } });
    const formatted = await client.next();
    assert.deepEqual(formatted.result, [{ range: { start: { line: 0, character: 0 }, end: { line: 1, character: 0 } }, newText: 'value := 1; // keep\n' }]);

    client.send(change(uri, 'value := 1; // keep\n', 2));
    await client.next();
    client.send({ jsonrpc: '2.0', id: 3, method: 'textDocument/formatting', params: { textDocument: { uri } } });
    assert.deepEqual((await client.next()).result, null);

    client.send(change(uri, 'value := ;\n', 3));
    await client.next();
    client.send({ jsonrpc: '2.0', id: 4, method: 'textDocument/formatting', params: { textDocument: { uri } } });
    assert.deepEqual((await client.next()).result, null);
  });
});

test('keeps documents isolated and clears diagnostics on close', async () => {
  await session(async client => {
    client.send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} });
    await client.next();
    client.send(open('file:///a.mini', 'a := ;\n', 1));
    assert.equal((await client.next()).params.diagnostics.length, 1);
    client.send(open('file:///b.mini', 'b := 1;\n', 1));
    assert.deepEqual((await client.next()).params.diagnostics, []);
    client.send({ jsonrpc: '2.0', method: 'textDocument/didClose', params: { textDocument: { uri: 'file:///a.mini' } } });
    const closed = await client.next();
    assert.equal(closed.params.uri, 'file:///a.mini');
    assert.deepEqual(closed.params.diagnostics, []);
  });
});

test('handles split and coalesced frames', async () => {
  await session(async client => {
    const init = client.frame({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} });
    client.write(init.subarray(0, 12));
    client.write(init.subarray(12));
    assert.equal((await client.next()).id, 1);

    const a = client.frame(open('file:///a.mini', 'a := 1;\n', 1));
    const b = client.frame({ jsonrpc: '2.0', id: 2, method: 'shutdown' });
    client.write(Buffer.concat([a, b]));
    assert.deepEqual((await client.next()).params.diagnostics, []);
    assert.deepEqual((await client.next()).result, null);
  });
});

test('uses UTF-16 offsets for CRLF and astral text', async () => {
  await session(async client => {
    client.send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} });
    await client.next();
    const text = 'text := "😀";\r\nvalue := ;\r\n';
    client.send(open('file:///emoji.mini', text, 1));
    const published = await client.next();
    assert.deepEqual(published.params.diagnostics[0].range, { start: { line: 1, character: 9 }, end: { line: 1, character: 10 } });
  });
});

test('reports unknown requests and ignores unknown notifications', async () => {
  await session(async client => {
    client.send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} });
    await client.next();
    client.send({ jsonrpc: '2.0', method: 'textDocument/didSave', params: {} });
    client.send({ jsonrpc: '2.0', id: 2, method: 'textDocument/rename', params: {} });
    const error = await client.next();
    assert.equal(error.id, 2);
    assert.equal(error.error?.code, -32601);
    client.send({ jsonrpc: '2.0', id: 3, method: 'shutdown' });
    assert.deepEqual((await client.next()).result, null);
  });
});

test('exiting without shutdown is an error', async () => {
  await session(async client => {
    client.send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} });
    await client.next();
    client.send({ jsonrpc: '2.0', method: 'exit' });
    assert.equal(await client.close(), 1);
  });
});

const documented = [
  '/// Adds two numbers.',
  'fn add(a, b) {',
  '    return a + b;',
  '}',
  '',
  '/// The answer.',
  'answer := 1;',
  'value := add(answer, 2);',
  '',
].join('\n');

function positionOf(text: string, needle: string, occurrence = 0): { line: number; character: number } {
  let index = -1;
  for (let count = 0; count <= occurrence; count++) index = text.indexOf(needle, index + 1);
  assert.notEqual(index, -1, 'missing needle: ' + needle);
  const before = text.slice(0, index);
  return { line: (before.match(/\n/g) ?? []).length, character: index - before.lastIndexOf('\n') - 1 };
}

async function openDocument(client: Client, uri: string, text: string): Promise<void> {
  client.send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} });
  await client.next();
  client.send(open(uri, text, 1));
  await client.next();
}

test('hovers functions and variables with their documentation', async () => {
  await session(async client => {
    const uri = 'file:///hover.mini';
    await openDocument(client, uri, documented);

    client.send({ jsonrpc: '2.0', id: 2, method: 'textDocument/hover', params: { textDocument: { uri }, position: positionOf(documented, 'add', 1) } });
    const fn = await client.next();
    assert.match(fn.result.contents.value, /```mini\nfn add\(a, b\)\n```/);
    assert.match(fn.result.contents.value, /Adds two numbers\./);
    assert.deepEqual(fn.result.range, { start: { line: 7, character: 9 }, end: { line: 7, character: 12 } });

    client.send({ jsonrpc: '2.0', id: 3, method: 'textDocument/hover', params: { textDocument: { uri }, position: positionOf(documented, 'answer', 1) } });
    const variable = await client.next();
    assert.match(variable.result.contents.value, /```mini\nanswer :=\n```/);
    assert.match(variable.result.contents.value, /The answer\./);
  });
});

test('blank lines do not split declaration docs and header docs stay file scoped', async () => {
  await session(async client => {
    const uri = 'file:///doc-boundaries.mini';
    const text = [
      '/// File purpose.',
      'io := import "core/io";',
      '',
      '/// Declaration detail.',
      '',
      'fn documented() { return 1; }',
    ].join('\n');
    await openDocument(client, uri, text);

    client.send({ jsonrpc: '2.0', id: 2, method: 'textDocument/hover', params: { textDocument: { uri }, position: positionOf(text, 'documented') } });
    const hover = await client.next();
    assert.match(hover.result.contents.value, /Declaration detail\./);
    assert.doesNotMatch(hover.result.contents.value, /File purpose\./);
  });
});

test('hovers imported module members and aliases and returns null for unimported identifiers', async () => {
  await session(async client => {
    const uri = 'file:///common-functions.mini';
    const text = 'io := import "core/io";\ndisplay := import "core/display";\nio.write("ok");\ndisplay.to_text("ok");\nvalue := missing;\n';
    await openDocument(client, uri, text);

    client.send({ jsonrpc: '2.0', id: 2, method: 'textDocument/hover', params: { textDocument: { uri }, position: positionOf(text, 'write') } });
    const commonFunction = await client.next();
    assert.match(commonFunction.result.contents.value, /fn write\(\)/);

    client.send({ jsonrpc: '2.0', id: 3, method: 'textDocument/hover', params: { textDocument: { uri }, position: positionOf(text, 'to_text') } });
    const toText = await client.next();
    assert.match(toText.result.contents.value, /fn to_text\(value\)/);

    client.send({ jsonrpc: '2.0', id: 4, method: 'textDocument/hover', params: { textDocument: { uri }, position: positionOf(text, 'missing') } });
    assert.equal((await client.next()).result, null);
  });
});

test('completes local declarations, import aliases, dot-qualified members, and keywords', async () => {
  await session(async client => {
    const uri = 'file:///complete.mini';
    const text = 'io := import "core/io";\n' + documented + 'io.wr\n';
    await openDocument(client, uri, text);

    client.send({ jsonrpc: '2.0', id: 2, method: 'textDocument/completion', params: { textDocument: { uri }, position: { line: 9, character: 5 } } });
    const dotPrefixed = await client.next();
    const dotLabels = dotPrefixed.result.items.map((item: { label: string }) => item.label);
    assert.ok(dotLabels.includes('write'));
    assert.ok(dotLabels.includes('write_error'));
    assert.ok(dotLabels.includes('write_line'));
    assert.ok(!dotLabels.includes('add'));
    assert.ok(dotLabels.every((label: string) => label.startsWith('wr')));

    client.send({ jsonrpc: '2.0', id: 3, method: 'textDocument/completion', params: { textDocument: { uri }, position: { line: 10, character: 0 } } });
    const all = await client.next();
    const labels = all.result.items.map((item: { label: string }) => item.label);
    for (const label of ['add', 'answer', 'io', 'import', 'fn', 'while']) assert.ok(labels.includes(label), label);
    assert.ok(!labels.includes('io_write'));
    assert.ok(!labels.includes('var'));
    const add = all.result.items.find((item: { label: string }) => item.label === 'add');
    assert.equal(add.detail, 'fn add(a, b)');
    assert.match(add.documentation.value, /Adds two numbers\./);
  });
});

test('does not complete inside comments or text', async () => {
  await session(async client => {
    const uri = 'file:///quiet.mini';
    const text = '// wr\nwrite("wr");\n';
    await openDocument(client, uri, text);

    client.send({ jsonrpc: '2.0', id: 2, method: 'textDocument/completion', params: { textDocument: { uri }, position: positionOf(text, 'wr') } });
    assert.deepEqual((await client.next()).result.items, []);

    client.send({ jsonrpc: '2.0', id: 3, method: 'textDocument/completion', params: { textDocument: { uri }, position: positionOf(text, 'wr', 2) } });
    assert.deepEqual((await client.next()).result.items, []);
  });
});

test('jumps to function and variable declarations', async () => {
  await session(async client => {
    const uri = 'file:///definition.mini';
    await openDocument(client, uri, documented);

    client.send({ jsonrpc: '2.0', id: 2, method: 'textDocument/definition', params: { textDocument: { uri }, position: positionOf(documented, 'add', 1) } });
    assert.deepEqual((await client.next()).result, {
      uri, range: { start: { line: 1, character: 3 }, end: { line: 1, character: 6 } },
    });

    client.send({ jsonrpc: '2.0', id: 3, method: 'textDocument/definition', params: { textDocument: { uri }, position: positionOf(documented, 'answer', 2) } });
    assert.deepEqual((await client.next()).result, {
      uri, range: { start: { line: 6, character: 0 }, end: { line: 6, character: 6 } },
    });
  });
});

test('returns no definition for common functions or unknown identifiers', async () => {
  await session(async client => {
    const uri = 'file:///no-definition.mini';
    const text = 'io_write("ok");\nvalue := missing;\n';
    await openDocument(client, uri, text);

    client.send({ jsonrpc: '2.0', id: 2, method: 'textDocument/definition', params: { textDocument: { uri }, position: positionOf(text, 'io_write') } });
    assert.equal((await client.next()).result, null);

    client.send({ jsonrpc: '2.0', id: 3, method: 'textDocument/definition', params: { textDocument: { uri }, position: positionOf(text, 'missing') } });
    assert.equal((await client.next()).result, null);
  });
});

test('rewrites canonical mini:// links in hover docs to workspace file URIs', async () => {
  await session(async client => {
    const uri = 'file:///hover-links.mini';
    const text = '/// See [intrinsics](mini://docs/language#accepted-form-intrinsic-declarations).\nfn helper() { return 0; }\nhelper();\n';
    await openDocument(client, uri, text);

    client.send({ jsonrpc: '2.0', id: 2, method: 'textDocument/hover', params: { textDocument: { uri }, position: positionOf(text, 'helper();') } });
    const response = await client.next();
    const hover = response.result as { contents?: { value?: string } } | null;
    assert.ok(hover?.contents?.value?.includes('file://'));
    assert.ok(hover?.contents?.value?.includes('/docs/language.md#L'));
  });
});

test('publishes multiple diagnostics (warnings and errors) in one in-process pass', async () => {
  await session(async client => {
    const uri = 'file:///multi-diag.mini';
    const text = 'if (true) {\n    a := 1 + "x";\n    b := !1;\n}\n';
    client.send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} });
    await client.next();
    client.send(open(uri, text, 1));
    const published = await client.next();
    assert.equal(published.method, 'textDocument/publishDiagnostics');
    const diags = published.params.diagnostics as Array<{ severity: number; message: string }>;
    assert.equal(diags.length, 3);
    assert.equal(diags[0]?.severity, 2);
    assert.equal(diags[0]?.message, 'unnecessary condition parentheses');
    assert.equal(diags[1]?.severity, 1);
    assert.equal(diags[1]?.message, '+ needs two numbers or two texts');
    assert.equal(diags[2]?.severity, 1);
    assert.equal(diags[2]?.message, '! needs a boolean');
  });
});

test('Stage S7: multi-file cross-definition, unsaved cross-buffer hover, import jump, documentSymbol, and references', async () => {
  const proj = mkdtempSync(join(tmpdir(), 'mini-lsp-s7-'));
  try {
    mkdirSync(join(proj, 'src', 'lib'), { recursive: true });
    writeFileSync(
      join(proj, 'mini.json'),
      JSON.stringify({ name: 'lsp-demo', entry: 'src/main.mini', libs: ['src/lib'], target: 'js' }),
      'utf8'
    );
    const greetPath = join(proj, 'src', 'lib', 'greet.mini');
    const mainPath = join(proj, 'src', 'main.mini');
    const greetText = '/// Original greeting doc.\nfn greet_message(who) {\n    return "Hi " + who;\n}\n';
    const mainText = 'greet := import "greet";\n\nanswer := greet.greet_message("mini");\n';
    writeFileSync(greetPath, greetText, 'utf8');
    writeFileSync(mainPath, mainText, 'utf8');

    const rootUri = `file://${proj}`;
    const greetUri = `file://${greetPath}`;
    const mainUri = `file://${mainPath}`;

    await session(async client => {
      client.send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { rootUri } });
      const init = await client.next();
      assert.equal(init.result.capabilities.documentSymbolProvider, true);
      assert.equal(init.result.capabilities.referencesProvider, true);

      client.send(open(mainUri, mainText, 1));
      const diag1 = await client.next();
      assert.equal(diag1.method, 'textDocument/publishDiagnostics');
      assert.equal(diag1.params.diagnostics.length, 0);

      client.send({
        jsonrpc: '2.0',
        id: 2,
        method: 'textDocument/definition',
        params: { textDocument: { uri: mainUri }, position: { line: 2, character: 18 } },
      });
      const defRes = await client.next();
      assert.equal(defRes.result.uri, greetUri);
      assert.equal(defRes.result.range.start.line, 1);

      client.send({
        jsonrpc: '2.0',
        id: 3,
        method: 'textDocument/definition',
        params: { textDocument: { uri: mainUri }, position: { line: 0, character: 18 } },
      });
      const impRes = await client.next();
      assert.equal(impRes.result.uri, greetUri);
      assert.equal(impRes.result.range.start.line, 0);

      client.send({
        jsonrpc: '2.0',
        id: 4,
        method: 'textDocument/hover',
        params: { textDocument: { uri: mainUri }, position: { line: 2, character: 18 } },
      });
      const hover1 = await client.next();
      assert.match(hover1.result.contents.value, /Original greeting doc\./);

      const updatedGreet = '/// Live unsaved doc update!\nfn greet_message(who) {\n    return "Hello " + who;\n}\n';
      client.send(open(greetUri, updatedGreet, 1));
      await client.next();

      client.send({
        jsonrpc: '2.0',
        id: 5,
        method: 'textDocument/hover',
        params: { textDocument: { uri: mainUri }, position: { line: 2, character: 18 } },
      });
      const hover2 = await client.next();
      assert.match(hover2.result.contents.value, /Live unsaved doc update!/);

      client.send({
        jsonrpc: '2.0',
        id: 6,
        method: 'textDocument/documentSymbol',
        params: { textDocument: { uri: greetUri } },
      });
      const syms = await client.next();
      assert.equal(syms.result.length, 1);
      assert.equal(syms.result[0].name, 'greet_message');
      assert.equal(syms.result[0].kind, 12);

      client.send({
        jsonrpc: '2.0',
        id: 7,
        method: 'textDocument/references',
        params: { textDocument: { uri: mainUri }, position: { line: 2, character: 18 } },
      });
      const refs = await client.next();
      const refUris = refs.result.map((r: { uri: string }) => r.uri);
      assert.ok(refUris.includes(greetUri), 'expected reference in greet.mini');
      assert.ok(refUris.includes(mainUri), 'expected reference in main.mini');

      client.send({ jsonrpc: '2.0', id: 8, method: 'shutdown' });
      await client.next();
      client.send({ jsonrpc: '2.0', method: 'exit' });
      assert.equal(await client.close(), 0);
    });
  } finally {
    rmSync(proj, { recursive: true, force: true });
  }
});

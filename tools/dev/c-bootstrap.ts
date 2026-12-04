#!/usr/bin/env node
/** Verify the C compiler matrix, both test drivers, and native bootstrap. */
import { createHash } from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { availableParallelism, tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

function equal(label: string, left: Buffer, right: Buffer): void {
  if (!left.equals(right)) throw new Error(`${label} differs`);
}

if (process.argv[2] === '--test-comparison') {
  equal('same', Buffer.from('same'), Buffer.from('same'));
  let rejected = false;
  try { equal('deliberate mismatch', Buffer.from('a'), Buffer.from('b')); } catch { rejected = true; }
  if (!rejected) throw new Error('comparison accepted a mismatch');
  process.stdout.write('Comparison rejects mismatches.\n');
  process.exit(0);
}
const fastOnly = process.argv[2] === '--fast';
if (process.argv.length > 3 || (process.argv.length === 3 && !fastOnly)) {
  throw new Error('usage: node tools/dev/c-bootstrap.ts [--fast | --test-comparison]');
}

const startedAt = performance.now();
const work = mkdtempSync(join(tmpdir(), 'mini-c-bootstrap-'));
const project = join(work, 'project');
let success = false;

function buildEnv(extraEnv: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv {
  const env = { ...process.env, ...extraEnv };
  if (!('MINI_TEST_WORKER' in extraEnv)) delete env.MINI_TEST_WORKER;
  return env;
}

function run(label: string, command: string, args: string[], extraEnv: NodeJS.ProcessEnv = {}): Buffer {
  const t0 = performance.now();
  process.stdout.write(`${label}`);
  const result = spawnSync(command, args, { cwd: project, env: buildEnv(extraEnv), maxBuffer: 64 * 1024 * 1024 });
  const elapsed = ((performance.now() - t0) / 1000).toFixed(2);
  process.stdout.write(` (${elapsed}s)\n`);
  if (result.error || result.status !== 0) {
    process.stderr.write(result.stdout ?? '');
    process.stderr.write(result.stderr ?? '');
    throw new Error(`${label} failed: ${result.error?.message ?? result.signal ?? result.status}`);
  }
  return result.stdout;
}

function runAsync(label: string, command: string, args: string[], extraEnv: NodeJS.ProcessEnv = {}): Promise<Buffer> {
  const t0 = performance.now();
  return new Promise((resolvePromise, rejectPromise) => {
    const child = spawn(command, args, { cwd: project, env: buildEnv(extraEnv), stdio: ['ignore', 'pipe', 'pipe'] });
    const outChunks: Buffer[] = [];
    const errChunks: Buffer[] = [];
    child.stdout.on('data', chunk => outChunks.push(Buffer.from(chunk)));
    child.stderr.on('data', chunk => errChunks.push(Buffer.from(chunk)));
    child.on('error', err => rejectPromise(new Error(`${label} failed: ${err.message}`)));
    child.on('close', (code, signal) => {
      const elapsed = ((performance.now() - t0) / 1000).toFixed(2);
      process.stdout.write(`${label} (${elapsed}s)\n`);
      const stdout = Buffer.concat(outChunks);
      const stderr = Buffer.concat(errChunks);
      if (code !== 0) {
        process.stderr.write(stdout);
        process.stderr.write(stderr);
        rejectPromise(new Error(`${label} failed: ${signal ?? code}`));
        return;
      }
      resolvePromise(stdout);
    });
  });
}

const cc = process.env.CC || 'cc';

function compileC(source: string, binary: string): void {
  run(`Build ${basename(binary)}`, cc, ['-std=c11', '-O3', '-Wall', '-Wextra', '-Werror', source, '-o', binary]);
}

try {
  cpSync(root, project, {
    recursive: true,
    verbatimSymlinks: true,
    filter: source => {
      const relative = source.slice(root.length + 1);
      if (source === root) return true;
      if (relative.split('/').some(part => ['.git', '.cache', 'node_modules', 'dist'].includes(part))) return false;
      if (relative.startsWith('bin/') && relative !== 'bin/bootstrap') return false;
      return true;
    },
  });
  run('Build isolated JS bootstrap', './bin/bootstrap', []);
  const seed = join(project, 'dist/compile.js');
  const source = join(project, 'tools/compiler.mini');
  const jsDir = join(work, 'js');
  const cDir = join(work, 'c');
  mkdirSync(jsDir);
  mkdirSync(cDir);
  const jsCompiler = join(jsDir, 'compiler.js');
  const cCompiler = join(cDir, 'compiler.js');
  const firstC = join(jsDir, 'compiler.c');
  const secondC = join(cDir, 'compiler.c');
  const firstBinary = join(jsDir, 'compiler');
  const secondBinary = join(cDir, 'compiler');

  run('JS compiler → JS compiler', 'node', [seed, source, jsCompiler]);
  run('JS compiler → C compiler', 'node', [seed, '--target', 'c', source, firstC]);
  compileC(firstC, firstBinary);
  run('C compiler → JS compiler', firstBinary, [source, cCompiler]);
  run('C compiler → C compiler', firstBinary, ['--target', 'c', source, secondC]);
  compileC(secondC, secondBinary);
  equal('JS compiler generation', readFileSync(seed), readFileSync(jsCompiler));
  equal('cross-target JS compiler', readFileSync(jsCompiler), readFileSync(cCompiler));
  equal('cross-target C compiler', readFileSync(firstC), readFileSync(secondC));
  equal('C compiler header', readFileSync(join(jsDir, 'compiler.h')), readFileSync(join(cDir, 'compiler.h')));

  const sample = join(project, 'cases/language/005-001-bindings-io.mini');
  const compilers: [string, string[]][] = [
    ['node', [jsCompiler]], ['node', [cCompiler]], [firstBinary, []], [secondBinary, []],
  ];
  let sampleOutput: Buffer | undefined;
  for (const [index, [command, prefix]] of compilers.entries()) {
    const output = join(work, `sample-${index}.js`);
    run(`Run compiler generation ${index + 1}`, command, [...prefix, sample, output]);
    const bytes = readFileSync(output);
    if (sampleOutput) equal('sample compiler output', sampleOutput, bytes);
    sampleOutput = bytes;
  }

  if (!fastOnly) {
    const nativeTestC = join(project, 'dist/test-native.c');
    const nativeTest = join(project, 'dist/test-native');
    run('Emit native test driver', 'node', [seed, '--target', 'c', join(project, 'tools/dev/test.mini'), nativeTestC]);
    compileC(nativeTestC, nativeTest);
    const halfJobs = String(Math.max(1, Math.floor(availableParallelism() / 2)));
    const [jsResults, cResults] = await Promise.all([
      runAsync('Run JS test driver and workers', 'node', [join(project, 'dist/test.js'), '--verbose'], { MINI_TEST_JOBS: halfJobs }),
      runAsync('Run C test driver and workers', nativeTest, ['--verbose'], { MINI_TEST_WORKER: nativeTest, MINI_TEST_JOBS: halfJobs }),
    ]);
    equal('test scenario results', jsResults, cResults);
  }

  const nativeBootstrapC = join(project, 'dist/bootstrap.c');
  const nativeBootstrap = join(project, 'dist/bootstrap-native');
  run('Emit native bootstrap', 'node', [seed, '--target', 'c', join(project, 'tools/dev/bootstrap.mini'), nativeBootstrapC]);
  compileC(nativeBootstrapC, nativeBootstrap);
  const expectedSeed = readFileSync(seed);
  run('Run native bootstrap', nativeBootstrap, []);
  equal('native bootstrap compiler', expectedSeed, readFileSync(seed));
  run('Verify JS bootstrap', join(project, 'bin/mini'), ['verify']);
  const totalSec = ((performance.now() - startedAt) / 1000).toFixed(2);
  process.stdout.write(`C compiler SHA-256: ${createHash('sha256').update(readFileSync(firstC)).digest('hex')}\n`);
  process.stdout.write(`Total time: ${totalSec}s${fastOnly ? ' (--fast)' : ''}\n`);
  success = true;
} finally {
  if (success) rmSync(work, { recursive: true, force: true });
  else process.stderr.write(`C bootstrap artifacts retained: ${work}\n`);
}

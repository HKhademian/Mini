import { spawn } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { resolve } from 'node:path';

type Task = Record<string, unknown>;

type Outcome = {
  status: number;
  signal: string;
  stdout: string;
  stderr: string;
  error: string;
};

const requestPath = process.argv[2];
const resultsPath = process.argv[3];
if (!requestPath || !resultsPath) throw new Error('request and result paths are required');
const request = JSON.parse(readFileSync(requestPath, 'utf8')) as {
  jobs: number;
  script: string;
  tasks: Task[];
  progress: boolean;
  reportFailures: boolean;
  reportWorkers: boolean;
};
const runnableCount = request.tasks.filter(task => task.kind !== 'pending').length;
const requestedJobs = request.jobs > 0 ? request.jobs : availableParallelism();
const appliedJobs = runnableCount === 0 ? 0 : Math.max(1, Math.min(requestedJobs, runnableCount));
const concurrency = Math.max(1, appliedJobs);
const progressInterval = Math.max(3, Math.ceil(runnableCount / 12));
const outcomes: Outcome[] = new Array(request.tasks.length);
// Schedule heavy isolated tool tasks first (LPT) and serial tasks last to avoid idle-core tails,
// while still storing every outcome at its original index for deterministic reporting.
const heavyParallel: number[] = [];
const normalParallel: number[] = [];
const serialIndices: number[] = [];
for (let i = 0; i < request.tasks.length; i++) {
  const task = request.tasks[i]!;
  if (task.kind === 'pending') {
    outcomes[i] = { status: 2, signal: '', stdout: '', stderr: '', error: '' };
  } else if (task.serial === true) {
    serialIndices.push(i);
  } else if (typeof task.label === 'string' && (task.label.startsWith('tooling.release/') || task.label.startsWith('tooling.verify/'))) {
    heavyParallel.push(i);
  } else {
    normalParallel.push(i);
  }
}
const order = [...heavyParallel, ...normalParallel, ...serialIndices];
let next = 0;
let active = 0;
let settled = request.tasks.length - order.length;
let completed = 0;
let wroteResults = false;

if (request.reportWorkers) {
  const taskWord = runnableCount === 1 ? 'job' : 'jobs';
  const workerWord = appliedJobs === 1 ? 'worker' : 'workers';
  process.stderr.write(`Using ${appliedJobs} ${workerWord} for ${runnableCount} test ${taskWord}\n`);
}

function finish(): void {
  if (wroteResults) return;
  wroteResults = true;
  writeFileSync(resultsPath!, JSON.stringify(outcomes));
}

function runTask(index: number): void {
  const task = request.tasks[index]!;
  const script = resolve(request.script);
  const command = script.endsWith('.js') ? process.execPath : script;
  const args = script.endsWith('.js') ? [script, '--_worker', JSON.stringify(task)] : ['--_worker', JSON.stringify(task)];
  const env = { ...process.env };
  delete env.MINI_TEST_WORKER;
  if (task.serial === true) {
    Object.assign(env, { MINI_TEST_JOBS: '1', MINI_TEST_MUTE: '1', MINI_TEST_NESTED: '1' });
  }
  const child = spawn(command, args, {
    cwd: process.cwd(),
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stdout = '';
  let stderr = '';
  let error = '';
  child.stdout.setEncoding('utf8').on('data', chunk => { stdout += chunk; });
  child.stderr.setEncoding('utf8').on('data', chunk => { stderr += chunk; });
  child.on('error', reason => { error = reason.message; });
  child.on('close', (status, signal) => {
    outcomes[index] = { status: status ?? 1, signal: signal ?? '', stdout, stderr, error };
    if (request.reportFailures) {
      let failure = status !== 0;
      let message = '';
      try {
        const result = JSON.parse(stdout) as { ok?: unknown; message?: unknown };
        if (result.ok !== true) {
          failure = true;
          if (typeof result.message === 'string') message = result.message;
        }
      } catch {
        failure = true;
      }
      if (failure) {
        if (message === '') {
          message = stderr || error || (status === 0 ? 'worker returned an invalid result' : `worker exited with status ${status ?? signal ?? 1}`);
        }
        process.stderr.write(`FAIL ${String(task.label)}: ${message}\n`);
      }
    }
    active--;
    settled++;
    completed++;
    if (request.progress && (completed % progressInterval === 0 || completed === runnableCount)) {
      process.stderr.write(`Progress: ${completed}/${runnableCount} test jobs complete\n`);
    }
    schedule();
  });
}

function schedule(): void {
  while (active < concurrency && next < order.length) {
    const index = order[next]!;
    const task = request.tasks[index]!;
    const serial = task.serial === true;
    if (serial && active > 0) return;
    next++;
    active++;
    runTask(index);
    if (serial) return;
  }
  if (settled === request.tasks.length) finish();
}

if (request.tasks.length === 0) {
  finish();
} else {
  schedule();
}

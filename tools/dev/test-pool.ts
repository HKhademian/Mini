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
// Schedule heavy release tasks with bounded concurrency alongside normal parallel tasks
// so heavy clones never stampede disk/CPU on low-vCPU CI runners while keeping
// every worker busy and preserving deterministic index-ordered outcomes.
const heavyQueue: number[] = [];
const normalQueue: number[] = [];
const serialQueue: number[] = [];
for (let i = 0; i < request.tasks.length; i++) {
  const task = request.tasks[i]!;
  if (task.kind === 'pending') {
    outcomes[i] = { status: 2, signal: '', stdout: '', stderr: '', error: '' };
  } else if (task.serial === true) {
    serialQueue.push(i);
  } else if (typeof task.label === 'string' && task.label.startsWith('tooling.release/')) {
    heavyQueue.push(i);
  } else {
    normalQueue.push(i);
  }
}
const maxHeavy = concurrency <= 4 ? 1 : Math.min(3, Math.floor(concurrency / 3));
let heavyNext = 0;
let normalNext = 0;
let serialNext = 0;
let activeHeavy = 0;
let active = 0;
let settled = request.tasks.length - (heavyQueue.length + normalQueue.length + serialQueue.length);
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

function runTask(index: number, isHeavy: boolean): void {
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
    if (isHeavy) activeHeavy--;
    settled++;
    completed++;
    if (request.progress && (completed % progressInterval === 0 || completed === runnableCount)) {
      process.stderr.write(`Progress: ${completed}/${runnableCount} test jobs complete\n`);
    }
    schedule();
  });
}

function schedule(): void {
  while (active < concurrency) {
    if (heavyNext < heavyQueue.length && activeHeavy < maxHeavy) {
      const index = heavyQueue[heavyNext++]!;
      active++;
      activeHeavy++;
      runTask(index, true);
      continue;
    }
    if (normalNext < normalQueue.length) {
      const index = normalQueue[normalNext++]!;
      active++;
      runTask(index, false);
      continue;
    }
    if (heavyNext < heavyQueue.length) {
      // Waiting for a heavy slot to free up before starting serial tasks.
      return;
    }
    if (serialNext < serialQueue.length) {
      if (active > 0) return;
      const index = serialQueue[serialNext++]!;
      active++;
      runTask(index, false);
      return;
    }
    break;
  }
  if (settled === request.tasks.length) finish();
}

if (request.tasks.length === 0) {
  finish();
} else {
  schedule();
}

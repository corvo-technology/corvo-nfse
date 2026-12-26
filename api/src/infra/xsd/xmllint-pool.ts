import { dirname, join } from 'node:path';
import { Worker } from 'node:worker_threads';

/** One XML checked against one schema (plus the files it imports). */
export interface XsdJob {
  readonly xml: { readonly fileName: string; readonly contents: string };
  readonly schema: { readonly fileName: string; readonly contents: string };
  readonly preload: readonly { fileName: string; contents: string }[];
}

export interface XsdViolationLine {
  readonly message: string;
  readonly line?: number;
}

export interface XsdJobResult {
  readonly valid: boolean;
  readonly violations: readonly XsdViolationLine[];
}

export interface XmllintPoolOptions {
  /** Worker threads kept alive (started on demand). Default 1 (caps memory: each run holds up to 32 MiB of WebAssembly). */
  readonly size?: number;
  /** A job that takes longer than this kills its worker and fails. Default 15 s. */
  readonly timeoutMs?: number;
  /** A worker is replaced after this many jobs, so its memory never grows without bound. Default 2000. */
  readonly maxJobsPerWorker?: number;
  /** Jobs waiting for a free worker; more than this fails fast. Default 500. */
  readonly maxQueue?: number;
}

interface WorkerReply {
  readonly id: number;
  readonly exitCode: number;
  readonly stderr: string;
}

interface Pending {
  readonly id: number;
  readonly job: XsdJob;
  readonly resolve: (result: XsdJobResult) => void;
  readonly reject: (error: Error) => void;
  timer?: NodeJS.Timeout;
  retried: boolean;
}

interface Slot {
  readonly worker: Worker;
  jobs: number;
  current?: Pending;
}

/**
 * The worker body. It runs inside the worker thread (as a string, so it works the same under
 * ts-node, jest and the compiled build). xmllint-wasm starts a new thread and compiles the
 * WebAssembly for EVERY call; here the thread stays up and the WebAssembly is compiled once,
 * only a fresh libxml2 instance (with its own memory) runs per job.
 */
const WORKER_SOURCE = `
const { parentPort, workerData } = require('node:worker_threads');
const { readFileSync } = require('node:fs');
const Module = require(workerData.modulePath);
const compiled = new WebAssembly.Module(readFileSync(workerData.wasmPath));
parentPort.on('message', async (msg) => {
  if (!msg || msg.kind !== 'job') return;
  let stderr = '';
  let exitCode = -1;
  try {
    await new Promise((resolve) => {
      let done = false;
      const finish = (code) => { if (!done) { done = true; exitCode = code; resolve(); } };
      Module({
        inputFiles: msg.inputFiles,
        arguments: msg.args,
        print() {},
        printErr(text) { stderr += text + '\\n'; },
        onExit: finish,
        onAbort(reason) { stderr = 'WASM Abort: ' + reason; finish(-1); },
        wasmMemory: new WebAssembly.Memory({ initial: msg.initialMemory, maximum: msg.maxMemory }),
        instantiateWasm(imports, success) {
          WebAssembly.instantiate(compiled, imports).then((instance) => success(instance, compiled));
          return {};
        },
      }).catch((error) => { stderr = String((error && error.message) || error); finish(-1); });
    });
  } catch (error) {
    stderr = String((error && error.message) || error);
  }
  parentPort.postMessage({ id: msg.id, exitCode, stderr });
});
`;

const INITIAL_MEMORY_PAGES = 256;
const MAX_MEMORY_PAGES = 512;

/** Same reading of xmllint's output as xmllint-wasm: the last two lines are the summary. */
export function parseXmllintErrors(output: string): XsdViolationLine[] {
  const violations: XsdViolationLine[] = [];
  for (const raw of output.split('\n').slice(0, -2)) {
    const [fileName, lineNumber, ...rest] = raw.split(':');
    const located = Boolean(fileName && lineNumber && rest.length);
    if (!located && raw.trim().endsWith(' validates')) continue;
    if (!located) {
      violations.push({ message: raw });
      continue;
    }
    const line = parseInt(lineNumber, 10);
    violations.push({
      message: rest.join(':').trim(),
      ...(Number.isNaN(line) ? {} : { line }),
    });
  }
  return violations;
}

/**
 * A small pool of long-lived xmllint (WebAssembly) worker threads. Each worker runs one job at a
 * time and the rest wait in a bounded queue. A worker that dies, hangs or reaches its job limit
 * is replaced; a job lost to a dead worker is retried once.
 */
export class XmllintPool {
  private readonly size: number;
  private readonly timeoutMs: number;
  private readonly maxJobsPerWorker: number;
  private readonly maxQueue: number;
  private readonly slots: Slot[] = [];
  private readonly queue: Pending[] = [];
  private nextId = 1;
  private closed = false;

  constructor(options: XmllintPoolOptions = {}) {
    this.size = Math.max(1, options.size ?? 1);
    this.timeoutMs = options.timeoutMs ?? 15_000;
    this.maxJobsPerWorker = options.maxJobsPerWorker ?? 2000;
    this.maxQueue = options.maxQueue ?? 500;
  }

  validate(job: XsdJob): Promise<XsdJobResult> {
    if (this.closed)
      return Promise.reject(new Error('XSD validator is closed'));
    if (this.queue.length >= this.maxQueue)
      return Promise.reject(new Error('XSD validator queue is full'));
    return new Promise((resolve, reject) => {
      this.queue.push({
        id: this.nextId++,
        job,
        resolve,
        reject,
        retried: false,
      });
      this.pump();
    });
  }

  /** Stops every worker; waiting jobs fail. */
  async close(): Promise<void> {
    this.closed = true;
    const closing = new Error('XSD validator is closed');
    for (const pending of this.queue.splice(0)) pending.reject(closing);
    await Promise.all(
      this.slots.splice(0).map((slot) => {
        if (slot.current) {
          clearTimeout(slot.current.timer);
          slot.current.reject(closing);
          slot.current = undefined;
        }
        return slot.worker.terminate();
      }),
    );
  }

  /** Live worker threads (for tests and metrics). */
  get workerCount(): number {
    return this.slots.length;
  }

  /** Test hook: kills the worker threads without telling the pool, as a crash would. */
  killWorkersForTest(): Promise<number[]> {
    return Promise.all(this.slots.map((slot) => slot.worker.terminate()));
  }

  private pump(): void {
    while (this.queue.length > 0) {
      let slot = this.slots.find((candidate) => !candidate.current);
      if (!slot && this.slots.length < this.size) slot = this.spawn();
      if (!slot) return;
      this.run(slot, this.queue.shift()!);
    }
  }

  private spawn(): Slot {
    const xmllintDir = dirname(require.resolve('xmllint-wasm'));
    const worker = new Worker(WORKER_SOURCE, {
      eval: true,
      workerData: {
        modulePath: join(xmllintDir, 'xmllint-node.js'),
        wasmPath: join(xmllintDir, 'xmllint.wasm'),
      },
    });
    // An idle worker must not keep the process (or a test run) alive.
    worker.unref();
    const slot: Slot = { worker, jobs: 0 };
    worker.on('message', (reply: WorkerReply) => this.onReply(slot, reply));
    worker.on('error', (error: Error) => this.onDeath(slot, error));
    worker.on('exit', (code) =>
      this.onDeath(slot, new Error(`XSD worker exited (code ${code})`)),
    );
    this.slots.push(slot);
    return slot;
  }

  private run(slot: Slot, pending: Pending): void {
    slot.current = pending;
    slot.jobs++;
    const { job } = pending;
    pending.timer = setTimeout(() => {
      this.onDeath(
        slot,
        new Error(`XSD validation timed out after ${this.timeoutMs} ms`),
        false,
      );
    }, this.timeoutMs);
    slot.worker.ref();
    slot.worker.postMessage({
      kind: 'job',
      id: pending.id,
      inputFiles: [job.xml, job.schema, ...job.preload],
      args: ['--schema', job.schema.fileName, '--noout', job.xml.fileName],
      initialMemory: INITIAL_MEMORY_PAGES,
      maxMemory: MAX_MEMORY_PAGES,
    });
  }

  private onReply(slot: Slot, reply: WorkerReply): void {
    const pending = slot.current;
    if (pending?.id !== reply.id) return;
    clearTimeout(pending.timer);
    slot.current = undefined;
    slot.worker.unref();
    if (reply.exitCode === 0) pending.resolve({ valid: true, violations: [] });
    else if (reply.exitCode === 3 || reply.exitCode === 4)
      pending.resolve({
        valid: false,
        violations: parseXmllintErrors(reply.stderr),
      });
    else
      pending.reject(
        new Error(reply.stderr || `xmllint failed (code ${reply.exitCode})`),
      );
    if (slot.jobs >= this.maxJobsPerWorker) {
      this.remove(slot);
      void slot.worker.terminate().finally(() => this.pump());
    } else this.pump();
  }

  private remove(slot: Slot): void {
    const index = this.slots.indexOf(slot);
    if (index >= 0) this.slots.splice(index, 1);
  }

  /** The worker is gone (crash, exit, timeout): drop it and answer the job it was running. */
  private onDeath(slot: Slot, error: Error, retry = true): void {
    if (!this.slots.includes(slot)) return;
    this.remove(slot);
    void slot.worker.terminate().catch(() => undefined);
    const pending = slot.current;
    slot.current = undefined;
    if (pending) {
      clearTimeout(pending.timer);
      if (retry && !pending.retried && !this.closed) {
        pending.retried = true;
        this.queue.unshift(pending);
      } else pending.reject(error);
    }
    if (!this.closed) this.pump();
  }
}

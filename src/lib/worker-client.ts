// Main-thread side of the worker protocol: one lazily created worker per script,
// promise-based calls with progress callbacks.
import { RpcError, type ProgressFn, type RpcResponse } from "./rpc-types";

type Pending = { resolve: (v: unknown) => void; reject: (e: Error) => void; progress?: ProgressFn };

export class WorkerClient {
  private worker: Worker | null = null;
  private nextId = 1;
  private pending = new Map<number, Pending>();

  constructor(
    private url: string,
    private type: WorkerType = "classic",
  ) {}

  private get(): Worker {
    if (this.worker) return this.worker;
    const w = new Worker(this.url, { type: this.type });
    w.addEventListener("message", (event: MessageEvent<RpcResponse>) => {
      const msg = event.data;
      const p = this.pending.get(msg.id);
      if (!p) return;
      if (msg.type === "progress") p.progress?.(msg.value, msg.label);
      else if (msg.type === "result") {
        this.pending.delete(msg.id);
        p.resolve(msg.value);
      } else {
        this.pending.delete(msg.id);
        p.reject(new RpcError(msg.message, msg.code));
      }
    });
    w.addEventListener("error", (event) => {
      const err = new RpcError(event.message || "The processing worker stopped unexpectedly.");
      for (const p of this.pending.values()) p.reject(err);
      this.pending.clear();
      this.worker?.terminate();
      this.worker = null;
    });
    this.worker = w;
    return w;
  }

  call<T>(method: string, args: unknown, opts: { transfer?: Transferable[]; progress?: ProgressFn } = {}): Promise<T> {
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, { resolve: resolve as (v: unknown) => void, reject, progress: opts.progress });
      this.get().postMessage({ id, method, args }, opts.transfer ?? []);
    });
  }

  /** Stops the worker and rejects any pending calls (used by "Start over"). */
  reset() {
    for (const p of this.pending.values()) p.reject(new RpcError("Cancelled", "cancelled"));
    this.pending.clear();
    this.worker?.terminate();
    this.worker = null;
  }
}

let pdfWorker: WorkerClient | null = null;
export function getPdfWorker() {
  if (!pdfWorker) pdfWorker = new WorkerClient("/workers/pdf.worker.js");
  return pdfWorker;
}

let imageWorker: WorkerClient | null = null;
export function getImageWorker() {
  if (!imageWorker) imageWorker = new WorkerClient("/workers/image.module.worker.js", "module");
  return imageWorker;
}

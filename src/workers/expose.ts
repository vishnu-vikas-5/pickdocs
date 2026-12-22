// Worker-side helper: registers method handlers and wires them to postMessage.
import type { ProgressFn, RpcRequest, RpcResponse } from "@/lib/rpc-types";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Handler = (args: any, progress: ProgressFn) => Promise<{ value: unknown; transfer?: Transferable[] }>;

export class WorkerError extends Error {
  code?: string;
  constructor(message: string, code?: string) {
    super(message);
    this.code = code;
  }
}

export function expose(handlers: Record<string, Handler>) {
  const post = (msg: RpcResponse, transfer: Transferable[] = []) =>
    (self as unknown as Worker).postMessage(msg, transfer);

  self.addEventListener("message", async (event: MessageEvent<RpcRequest>) => {
    const { id, method, args } = event.data;
    const handler = handlers[method];
    if (!handler) {
      post({ id, type: "error", message: `Unknown method ${method}` });
      return;
    }
    try {
      const { value, transfer } = await handler(args, (v, label) =>
        post({ id, type: "progress", value: v, label }),
      );
      post({ id, type: "result", value }, transfer ?? []);
    } catch (err) {
      const e = err as WorkerError;
      post({ id, type: "error", message: e?.message ?? String(err), code: e?.code });
    }
  });
}

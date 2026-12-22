// Message protocol shared by the main thread and the processing workers.
// Files travel as transferable ArrayBuffers and are never sent anywhere else.

export type RpcRequest = {
  id: number;
  method: string;
  args: unknown;
};

export type RpcResponse =
  | { id: number; type: "progress"; value: number; label?: string }
  | { id: number; type: "result"; value: unknown }
  | { id: number; type: "error"; message: string; code?: string };

export type ProgressFn = (value: number, label?: string) => void;

export class RpcError extends Error {
  code?: string;
  constructor(message: string, code?: string) {
    super(message);
    this.code = code;
  }
}

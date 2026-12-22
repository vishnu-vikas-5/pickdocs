// Thin wrapper around the qpdf WebAssembly build (Apache-2.0 qpdf, ISC wrapper).
// qpdf runs synchronously inside a worker; its text output is captured so we can
// report progress and turn its error messages into readable errors.

export interface QpdfFS {
  writeFile(path: string, data: Uint8Array): void;
  readFile(path: string): Uint8Array;
  unlink(path: string): void;
  mkdir(path: string): void;
  analyzePath(path: string): { exists: boolean };
  readdir(path: string): string[];
}

export interface QpdfInstance {
  callMain(args: string[]): number;
  FS: QpdfFS;
}

export interface QpdfRunResult {
  code: number;
  output: string[];
}

/**
 * Runs qpdf with the given arguments. In browsers the Emscripten build writes
 * stdout/stderr through console.log / console.error, so those are captured for
 * the duration of the call.
 */
export function runQpdf(q: QpdfInstance, args: string[], onLine?: (line: string) => void): QpdfRunResult {
  const output: string[] = [];
  const c = globalThis.console;
  const origLog = c.log;
  const origErr = c.error;
  const origWarn = c.warn;
  const capture = (...parts: unknown[]) => {
    const line = parts.map(String).join(" ");
    output.push(line);
    onLine?.(line);
  };
  c.log = capture;
  c.error = capture;
  c.warn = capture;
  let code: number;
  try {
    code = q.callMain(args);
  } catch (err) {
    // Emscripten throws an ExitStatus object when main calls exit().
    const status = (err as { status?: number })?.status;
    code = typeof status === "number" ? status : 2;
    if (typeof status !== "number") output.push(String(err));
  } finally {
    c.log = origLog;
    c.error = origErr;
    c.warn = origWarn;
  }
  return { code, output };
}

/** qpdf exit codes: 0 success, 3 success with warnings, 2 error. */
export function qpdfSucceeded(code: number) {
  return code === 0 || code === 3;
}

export function cleanupFs(q: QpdfInstance, paths: string[]) {
  for (const p of paths) {
    try {
      if (q.FS.analyzePath(p).exists) q.FS.unlink(p);
    } catch {
      /* ignore */
    }
  }
}

export function looksLikePasswordError(output: string[]) {
  return output.some((l) => /invalid password|password/i.test(l));
}

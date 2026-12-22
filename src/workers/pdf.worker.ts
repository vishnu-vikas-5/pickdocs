// The PDF processing worker. Everything runs locally in this worker: files are
// passed in as ArrayBuffers and the result is passed back the same way.
import { expose, WorkerError } from "./expose";
import { loadQpdf } from "./qpdf-loader";
import { MergeError, mergePdfs, type MergePage } from "@/core/merge";

expose({
  async ping() {
    const q = await loadQpdf();
    return { value: { ready: !!q } };
  },

  async merge(args: { files: { name: string; data: ArrayBuffer; password?: string }[]; pages: MergePage[] }, progress) {
    progress(0.02, "Loading the PDF engine");
    const q = await loadQpdf();
    progress(0.1, "Merging pages");
    try {
      const out = mergePdfs(
        q,
        args.files.map((f) => ({ name: f.name, data: new Uint8Array(f.data), password: f.password })),
        args.pages,
        (f) => progress(0.1 + f * 0.85, "Writing the merged PDF"),
      );
      progress(1, "Done");
      return { value: out.buffer, transfer: [out.buffer] };
    } catch (err) {
      if (err instanceof MergeError) throw new WorkerError(err.message, err.code);
      throw err;
    }
  },
});

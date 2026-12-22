// Merge PDFs with qpdf. qpdf copies page objects as they are (no re-rendering),
// keeps fonts, images, colours, annotations and links, renames clashing form
// field names, and fixes up links that point at pages included in the output.
import { cleanupFs, looksLikePasswordError, qpdfSucceeded, runQpdf, type QpdfInstance } from "./qpdf";

export interface MergeInput {
  name: string;
  data: Uint8Array;
  password?: string;
}

/** One output page: which input file, which page (0-based), extra clockwise rotation. */
export interface MergePage {
  file: number;
  page: number;
  rotate: 0 | 90 | 180 | 270;
}

export class MergeError extends Error {
  constructor(
    message: string,
    public code: "password" | "qpdf" | "empty",
    public fileIndex?: number,
  ) {
    super(message);
  }
}

/** Groups consecutive pages from the same file into qpdf page specs. */
export function buildPageSpecs(pages: MergePage[], fileArg: (file: number) => string[]): string[] {
  const args: string[] = [];
  let i = 0;
  while (i < pages.length) {
    const file = pages[i].file;
    const nums: number[] = [];
    while (i < pages.length && pages[i].file === file) {
      nums.push(pages[i].page + 1);
      i++;
    }
    args.push(...fileArg(file), nums.join(","));
  }
  return args;
}

export function buildMergeArgs(inputs: MergeInput[], pages: MergePage[], outPath: string, inPath: (i: number) => string) {
  const args = ["--empty", "--progress", "--pages"];
  args.push(
    ...buildPageSpecs(pages, (f) => {
      const a = [inPath(f)];
      if (inputs[f].password) a.push(`--password=${inputs[f].password}`);
      return a;
    }),
  );
  args.push("--");
  pages.forEach((p, idx) => {
    if (p.rotate) args.push(`--rotate=+${p.rotate}:${idx + 1}`);
  });
  args.push(outPath);
  return args;
}

export function mergePdfs(
  q: QpdfInstance,
  inputs: MergeInput[],
  pages: MergePage[],
  onProgress?: (fraction: number) => void,
): Uint8Array {
  if (pages.length === 0) throw new MergeError("There are no pages to merge.", "empty");
  const inPath = (i: number) => `/merge-in-${i}.pdf`;
  const outPath = "/merge-out.pdf";
  const used = [...new Set(pages.map((p) => p.file))];
  const tmp = [...used.map(inPath), outPath];
  try {
    for (const i of used) q.FS.writeFile(inPath(i), inputs[i].data);
    const args = buildMergeArgs(inputs, pages, outPath, inPath);
    const { code, output } = runQpdf(q, args, (line) => {
      const m = /write progress: (\d+)%/.exec(line);
      if (m) onProgress?.(Number(m[1]) / 100);
    });
    if (!qpdfSucceeded(code)) {
      if (looksLikePasswordError(output)) {
        const idx = used.find((i) => output.some((l) => l.includes(inPath(i))));
        throw new MergeError(
          `${idx !== undefined ? inputs[idx].name : "A file"} is password-protected. Enter its password to merge it.`,
          "password",
          idx,
        );
      }
      const detail = output.filter((l) => !/progress/.test(l)).slice(-3).join(" ");
      throw new MergeError(`Merging failed. ${detail}`.trim(), "qpdf");
    }
    return q.FS.readFile(outPath).slice();
  } finally {
    cleanupFs(q, tmp);
  }
}

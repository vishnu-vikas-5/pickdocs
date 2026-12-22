import type { Edit, EditProblem } from "@/core/edit/engine";
import type { FieldInfo, PageInfo, RunInfo } from "@/core/edit/document";

export type { Edit, EditProblem, FieldInfo, PageInfo, RunInfo };

export type Mode = "select" | "addText" | "rect" | "ellipse" | "line" | "highlight";

export type Selection = { kind: "run"; page: number; runId: string } | { kind: "item"; id: string } | null;

export type DrawEdit = Extract<Edit, { kind: "addText" | "image" | "shape" }>;
export type TextEdit = Extract<Edit, { kind: "text" }>;

export const textEditId = (page: number, runId: string) => `t:${page}:${runId}`;

let n = 0;
export const newId = (p: string) => `${p}${Date.now().toString(36)}${(n++).toString(36)}`;

export function hexToRgb(hex: string): [number, number, number] {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
  if (!m) return [0, 0, 0];
  return [parseInt(m[1], 16) / 255, parseInt(m[2], 16) / 255, parseInt(m[3], 16) / 255];
}

export function rgbToHex(c: [number, number, number]) {
  return "#" + c.map((v) => Math.round(v * 255).toString(16).padStart(2, "0")).join("");
}

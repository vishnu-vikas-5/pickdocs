"use client";

import { useId, useRef, useState, type DragEvent } from "react";
import { IconUpload } from "./icons";

export function DropZone({
  accept,
  multiple = false,
  onFiles,
  title,
  hint,
  compact = false,
}: {
  accept: string;
  multiple?: boolean;
  onFiles: (files: File[]) => void;
  title: string;
  hint?: string;
  compact?: boolean;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const id = useId();

  const handle = (list: FileList | null) => {
    if (!list || list.length === 0) return;
    onFiles(Array.from(list));
  };
  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setOver(false);
    handle(e.dataTransfer.files);
  };

  return (
    <div
      onDragOver={(e) => {
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={onDrop}
      className={`relative flex flex-col items-center justify-center rounded-2xl border-2 border-dashed text-center transition-colors ${
        over ? "border-accent bg-accent-soft" : "border-line bg-surface"
      } ${compact ? "gap-2 px-4 py-6" : "gap-3 px-6 py-14 sm:py-20"}`}
    >
      <span className={`flex items-center justify-center rounded-full bg-accent-soft text-accent ${compact ? "h-10 w-10" : "h-14 w-14"}`}>
        <IconUpload width={compact ? 20 : 28} height={compact ? 20 : 28} />
      </span>
      <label htmlFor={id} className={`font-semibold ${compact ? "text-base" : "text-lg"}`}>
        {title}
      </label>
      {hint && <p className="max-w-md text-sm text-muted">{hint}</p>}
      <button
        type="button"
        onClick={() => inputRef.current?.click()}
        className="mt-1 inline-flex min-h-11 items-center rounded-lg bg-accent px-5 py-2 text-sm font-medium text-white hover:bg-accent-strong dark:text-[#06211e]"
      >
        Choose {multiple ? "files" : "a file"}
      </button>
      <input
        ref={inputRef}
        id={id}
        type="file"
        accept={accept}
        multiple={multiple}
        className="sr-only"
        onChange={(e) => {
          handle(e.target.files);
          e.target.value = "";
        }}
      />
    </div>
  );
}

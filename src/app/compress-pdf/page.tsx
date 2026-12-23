import type { Metadata } from "next";
import { ToolPage } from "@/components/ToolPage";
import { CompressTool } from "@/components/compress/CompressTool";

export const metadata: Metadata = { title: "Compress PDF" };

export default function Page() {
  return (
    <ToolPage title="Compress PDF" description="Shrink PDFs while keeping text as real, selectable text. Fonts and colours never change.">
      <CompressTool />
    </ToolPage>
  );
}

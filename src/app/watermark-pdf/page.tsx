import type { Metadata } from "next";
import { ToolPage } from "@/components/ToolPage";
import { WatermarkPdfTool } from "@/components/watermark/WatermarkPdfTool";

export const metadata: Metadata = { title: "Watermark PDF" };

export default function Page() {
  return (
    <ToolPage title="Watermark PDF" description="Stamp text or your logo on every page, once or repeated across it, in any language. The pages underneath aren't rewritten.">
      <WatermarkPdfTool />
    </ToolPage>
  );
}

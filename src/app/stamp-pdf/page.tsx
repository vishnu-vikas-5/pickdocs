import type { Metadata } from "next";
import { ToolPage } from "@/components/ToolPage";
import { StampTool } from "@/components/pdf/StampTool";

export const metadata: Metadata = { title: "Page numbers & watermark" };

export default function Page() {
  return (
    <ToolPage title="Page numbers & watermark" description="Number every page or stamp a watermark across it. Everything already on the page stays as it was.">
      <StampTool />
    </ToolPage>
  );
}

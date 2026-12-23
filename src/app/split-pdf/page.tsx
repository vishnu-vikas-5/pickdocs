import type { Metadata } from "next";
import { ToolPage } from "@/components/ToolPage";
import { SplitTool } from "@/components/pdf/SplitTool";

export const metadata: Metadata = { title: "Split PDF" };

export default function Page() {
  return (
    <ToolPage title="Split PDF" description="Pull out the pages you need, or cut one PDF into several files. Pages are copied exactly, never redrawn.">
      <SplitTool />
    </ToolPage>
  );
}

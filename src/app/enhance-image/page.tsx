import type { Metadata } from "next";
import { ToolPage } from "@/components/ToolPage";
import { EnhanceTool } from "@/components/image/EnhanceTool";

export const metadata: Metadata = { title: "Enhance image" };

export default function Page() {
  return (
    <ToolPage title="Enhance image" description="Fix light, colour and sharpness, or turn a photographed page into a clean scan.">
      <EnhanceTool />
    </ToolPage>
  );
}

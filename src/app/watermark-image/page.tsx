import type { Metadata } from "next";
import { ToolPage } from "@/components/ToolPage";
import { WatermarkImageTool } from "@/components/watermark/WatermarkImageTool";

export const metadata: Metadata = { title: "Watermark photos" };

export default function Page() {
  return (
    <ToolPage title="Watermark photos" description="Add your name, a copyright line or your logo to one photo or a whole batch, with a live preview.">
      <WatermarkImageTool />
    </ToolPage>
  );
}

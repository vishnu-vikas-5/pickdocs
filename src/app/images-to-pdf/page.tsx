import type { Metadata } from "next";
import { ToolPage } from "@/components/ToolPage";
import { ImagesToPdfTool } from "@/components/pdf/ImagesToPdfTool";

export const metadata: Metadata = { title: "Images to PDF" };

export default function Page() {
  return (
    <ToolPage title="Images to PDF" description="Put photos and scans into one PDF, in the order you choose.">
      <ImagesToPdfTool />
    </ToolPage>
  );
}

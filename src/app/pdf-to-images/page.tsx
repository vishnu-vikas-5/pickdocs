import type { Metadata } from "next";
import { ToolPage } from "@/components/ToolPage";
import { PdfToImagesTool } from "@/components/pdf/PdfToImagesTool";

export const metadata: Metadata = { title: "PDF to images" };

export default function Page() {
  return (
    <ToolPage title="PDF to images" description="Turn each page into a sharp JPEG or PNG picture, in one ZIP.">
      <PdfToImagesTool />
    </ToolPage>
  );
}

import type { Metadata } from "next";
import { ToolPage } from "@/components/ToolPage";
import { PdfToWordTool } from "@/components/convert/PdfToWordTool";

export const metadata: Metadata = { title: "PDF to Word" };

export default function Page() {
  return (
    <ToolPage title="PDF to Word" description="Turn a PDF into a Word document you can edit, with its fonts, sizes, colours and pictures, or keep its exact look.">
      <PdfToWordTool />
    </ToolPage>
  );
}

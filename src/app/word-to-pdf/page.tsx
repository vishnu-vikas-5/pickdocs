import type { Metadata } from "next";
import { ToolPage } from "@/components/ToolPage";
import { WordToPdfTool } from "@/components/convert/WordToPdfTool";

export const metadata: Metadata = { title: "Word to PDF" };

export default function Page() {
  return (
    <ToolPage title="Word to PDF" description="Turn a .docx into a PDF with real, selectable text, laid out with fonts that match Word's.">
      <WordToPdfTool />
    </ToolPage>
  );
}

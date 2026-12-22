import type { Metadata } from "next";
import { ToolPage } from "@/components/ToolPage";
import { MergeTool } from "@/components/merge/MergeTool";

export const metadata: Metadata = { title: "Merge PDFs" };

export default function Page() {
  return (
    <ToolPage
      title="Merge PDFs"
      description="Combine PDFs into one file. Pages are copied as they are, so fonts, images, links and form fields stay intact."
    >
      <MergeTool />
    </ToolPage>
  );
}

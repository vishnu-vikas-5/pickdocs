import type { Metadata } from "next";
import { ComingSoon, ToolPage } from "@/components/ToolPage";

export const metadata: Metadata = { title: "Compress PDF" };

export default function Page() {
  return (
    <ToolPage title="Compress PDF" description="Shrink PDFs while keeping text real and selectable.">
      <ComingSoon stage="stage 3" />
    </ToolPage>
  );
}

import type { Metadata } from "next";
import { ComingSoon, ToolPage } from "@/components/ToolPage";

export const metadata: Metadata = { title: "Edit PDF" };

export default function Page() {
  return (
    <ToolPage title="Edit PDF" description="Change existing text in its original font, add text, images, shapes and signatures, and fill forms.">
      <ComingSoon stage="stage 2" />
    </ToolPage>
  );
}

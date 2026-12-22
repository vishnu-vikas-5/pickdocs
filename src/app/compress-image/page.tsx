import type { Metadata } from "next";
import { ComingSoon, ToolPage } from "@/components/ToolPage";

export const metadata: Metadata = { title: "Compress image" };

export default function Page() {
  return (
    <ToolPage title="Compress image" description="Make JPEG, PNG and WebP files smaller, one at a time or in a batch.">
      <ComingSoon stage="stage 4" />
    </ToolPage>
  );
}

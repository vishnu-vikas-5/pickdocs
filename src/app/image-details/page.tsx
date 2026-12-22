import type { Metadata } from "next";
import { ComingSoon, ToolPage } from "@/components/ToolPage";

export const metadata: Metadata = { title: "Image details" };

export default function Page() {
  return (
    <ToolPage title="Image details" description="See and edit photo metadata, spot GPS location, and strip what you do not want to share.">
      <ComingSoon stage="stage 4" />
    </ToolPage>
  );
}

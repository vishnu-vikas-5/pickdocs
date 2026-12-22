import type { Metadata } from "next";
import { ComingSoon, ToolPage } from "@/components/ToolPage";

export const metadata: Metadata = { title: "Enhance image" };

export default function Page() {
  return (
    <ToolPage title="Enhance image" description="Fix light, colour and sharpness, or turn a photographed page into a clean scan.">
      <ComingSoon stage="stage 4" />
    </ToolPage>
  );
}

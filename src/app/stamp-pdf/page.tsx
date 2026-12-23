import type { Metadata } from "next";
import { ToolPage } from "@/components/ToolPage";
import { StampTool } from "@/components/pdf/StampTool";

export const metadata: Metadata = { title: "Page numbers" };

export default function Page() {
  return (
    <ToolPage title="Page numbers" description="Number every page, in the corner and style you like. Everything already on the page stays as it was.">
      <StampTool />
    </ToolPage>
  );
}

import type { Metadata } from "next";
import { ToolPage } from "@/components/ToolPage";
import { DetailsTool } from "@/components/image/DetailsTool";

export const metadata: Metadata = { title: "Image details" };

export default function Page() {
  return (
    <ToolPage title="Image details" description="See and edit camera details, dates and GPS location, or strip it all. Also edits PDF document properties.">
      <DetailsTool />
    </ToolPage>
  );
}

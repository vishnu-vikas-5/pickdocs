import type { Metadata } from "next";
import { ToolPage } from "@/components/ToolPage";
import { CompressImageTool } from "@/components/image/CompressImageTool";

export const metadata: Metadata = { title: "Compress image" };

export default function Page() {
  return (
    <ToolPage title="Compress image" description="Smaller JPEG, PNG and WebP files with mozjpeg, libwebp and oxipng. One image or a whole batch.">
      <CompressImageTool />
    </ToolPage>
  );
}

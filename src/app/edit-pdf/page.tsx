import type { Metadata } from "next";
import { ToolPage } from "@/components/ToolPage";
import { EditTool } from "@/components/edit/EditTool";

export const metadata: Metadata = { title: "Edit PDF" };

export default function Page() {
  return (
    <ToolPage
      title="Edit PDF"
      description="Change text in place, in its original font, size and colour. Add text, images, shapes, highlights and signatures, and fill in forms. Everything you don't touch stays exactly as it was."
    >
      <EditTool />
    </ToolPage>
  );
}

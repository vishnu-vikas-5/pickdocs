import type { Metadata } from "next";
import { ToolPage } from "@/components/ToolPage";
import { HideTextTool } from "@/components/image/HideTextTool";

export const metadata: Metadata = { title: "Hide text in a photo" };

export default function Page() {
  return (
    <ToolPage title="Hide text in a photo" description="Tuck a secret message inside a picture that looks exactly the same, lock it with a password if you like, and reveal it again later.">
      <HideTextTool />
    </ToolPage>
  );
}

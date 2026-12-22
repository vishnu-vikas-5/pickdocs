import type { NextConfig } from "next";

// Pick Docs is a fully static app: every page is prerendered and all file
// processing happens in the browser. There are no server routes.
const nextConfig: NextConfig = {
  output: "export",
  images: { unoptimized: true },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;

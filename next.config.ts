import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  // tesseract.js (visiting-card OCR) dynamically loads its worker/core files by path at runtime — bundling
  // it would break those lookups, so it must run as a plain Node require instead.
  serverExternalPackages: ["tesseract.js"],
  allowedDevOrigins: ["192.168.0.102", "192.168.1.2"],
  experimental: {
    agentFeedback: true,
    serverActions: {
      allowedOrigins: ["192.168.0.102", "192.168.0.102:3000", "192.168.1.2"],
    },
  },
  cacheComponents: true,
  partialPrefetching: true,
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

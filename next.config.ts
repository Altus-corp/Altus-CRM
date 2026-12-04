import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  // tesseract.js (visiting-card OCR) dynamically loads its worker/core files by path at runtime — bundling
  // it would break those lookups, so it must run as a plain Node require instead.
  serverExternalPackages: ["tesseract.js"],
  // Vercel's output file tracing only bundles files it can statically see being required/read — it won't
  // pick up public/tessdata/eng.traineddata since tesseract.js reads it by a path built at runtime. Without
  // this, the file is served as a static CDN asset but isn't present on the serverless function's own
  // filesystem, which is what breaks a local (non-HTTP) langPath read on Vercel specifically.
  outputFileTracingIncludes: {
    "/api/crm2/visiting-card": ["./public/tessdata/**/*"],
  },
  allowedDevOrigins: ["192.168.0.102", "192.168.1.2"],
  experimental: {
    agentFeedback: true,
    agentUpgrade: "security",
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

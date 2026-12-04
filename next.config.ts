import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  // tesseract.js (visiting-card OCR) dynamically loads its worker/core files by path at runtime — bundling
  // it would break those lookups, so it must run as a plain Node require instead.
  serverExternalPackages: ["tesseract.js"],
  // Vercel's output file tracing only bundles files it can statically see being required/read. Two separate
  // gaps here, both silent on Vercel (worked locally where the whole repo's files are on disk anyway):
  // 1. public/tessdata/eng.traineddata — tesseract.js reads it by a path built at runtime, not a literal
  //    require(), so tracing misses it; it's otherwise only served from the public CDN, not present on the
  //    function's own filesystem.
  // 2. tesseract.js's actual OCR engine runs in a worker_threads.Worker (worker-script/node/index.js) started
  //    from a runtime-built path — tracing doesn't follow into a dynamically-started worker's own require()
  //    graph, so neither that worker script nor what it requires (getCore.js, and therefore the whole
  //    tesseract.js-core package with the real WASM OCR engine, ~44MB across all variants) made it into the
  //    deployed function at all. The worker thread then silently failed to load its engine and tesseract.js
  //    doesn't propagate that failure back to the main thread, which is what the createWorker() timeout in
  //    app/api/crm2/visiting-card/route.ts was actually catching. Our code always passes oem=1 (LSTM_ONLY),
  //    so only the three LSTM-mode core variants (one is picked by runtime SIMD feature detection) can ever
  //    be reached — including just those keeps this at ~20MB instead of the full ~44MB.
  outputFileTracingIncludes: {
    "/api/crm2/visiting-card": [
      "./public/tessdata/**/*",
      "./node_modules/tesseract.js/src/worker-script/**/*",
      "./node_modules/wasm-feature-detect/**/*",
      "./node_modules/tesseract.js-core/package.json",
      "./node_modules/tesseract.js-core/index.js",
      "./node_modules/tesseract.js-core/tesseract-core-lstm.*",
      "./node_modules/tesseract.js-core/tesseract-core-simd-lstm.*",
      "./node_modules/tesseract.js-core/tesseract-core-relaxedsimd-lstm.*",
    ],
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

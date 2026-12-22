import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    // Separate Expo/React Native project with its own lint setup ("npx expo lint" inside it).
    "altus-crm-mobile/**",
    // Marketing Manager: its own Next.js app with its own build, deployed separately (see marketing-manager/README.md).
    "marketing-manager/**",
  ]),
]);

export default eslintConfig;

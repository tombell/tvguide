import { defineConfig } from "oxfmt";

export default defineConfig({
  sortImports: true,
  ignorePatterns: ["**/dist/**", "**/dist-dev/**", "**/build/**", "pnpm-lock.yaml"],
});

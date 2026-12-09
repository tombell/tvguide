import cloudflare from "@cloudflare/oxlint-config";
import { defineConfig } from "oxlint";

export default defineConfig({
  extends: [cloudflare],
  env: cloudflare.env,
  ignorePatterns: [
    ...(cloudflare.ignorePatterns ?? []),
    "**/dist/**",
    "**/dist-dev/**",
    "**/build/**",
  ],
  rules: {
    // Target is ES2020 (webOS 4 Chromium 53), which lacks ES2021+/ES2022+ runtime methods.
    "prefer-object-has-own": "off",
    "unicorn/prefer-at": "off",
    "unicorn/prefer-string-replace-all": "off",
  },
});

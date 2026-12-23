import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const switchGatedEndpoint = "/\\/api\\/v1\\/notifications|\\/owner-settings/";
const switchGatedEndpointMessage =
  "This endpoint is registered only while Core's agent_presence switch is on. Call it from a module that receives the switch (see the ignores of this rule).";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    files: ["src/**/*.{ts,tsx,mjs}"],
    ignores: [
      "src/app/inbox/page.tsx",
      "src/components/inbox/inbox-center.tsx",
      "src/lib/agent-owner-settings.ts",
      "src/components/creator/agent-offline-wait-setting.tsx",
    ],
    rules: {
      "no-restricted-syntax": [
        "error",
        { selector: `Literal[value=${switchGatedEndpoint}]`, message: switchGatedEndpointMessage },
        { selector: `TemplateElement[value.raw=${switchGatedEndpoint}]`, message: switchGatedEndpointMessage },
      ],
    },
  },
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
  ]),
]);

export default eslintConfig;

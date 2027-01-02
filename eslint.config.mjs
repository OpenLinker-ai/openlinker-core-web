import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";
import workbench from "./scripts/collaboration-next-lint.mjs";

const switchGatedEndpoint = "/\\/api\\/v1\\/notifications|\\/owner-settings/";
const switchGatedEndpointMessage =
  "Call this endpoint only after checking the matching agent_presence or agent_sharing capability.";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  workbench,
  {
    files: ["src/**/*.{ts,tsx,mjs}"],
    ignores: [
      "src/app/inbox/page.tsx",
      "src/components/inbox/inbox-center.tsx",
      "src/lib/agent-owner-settings.ts",
      "src/components/collaboration/sharing.tsx",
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
  {
    files: ["src/components/collaboration/**/*.tsx", "src/lib/collaboration/**/*.ts"],
    rules: {
      "no-restricted-imports": ["error", {
        paths: [
          { name: "@/lib/api", message: "Use WorkClient or the gated requestJSON transport. Keep the actual response status." },
          { name: "@/hooks/use-api", message: "Use the collaboration transport and validate the complete response." },
        ],
      }],
      "no-restricted-globals": ["error", { name: "localStorage", message: "Keep collaboration content in memory." }],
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

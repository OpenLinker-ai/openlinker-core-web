import { relative } from "node:path";

const root = "src/components/collaboration/next/";
const files = [
  root + "**/*.{ts,tsx,js,jsx,mjs}",
  "src/app/my/{workbench,delegations}/**/*.{ts,tsx,js,jsx,mjs}",
  "src/messages/collaboration-{next,checks,sharing,devices,delegations}*.ts",
  "scripts/collaboration-next*.mjs",
  "scripts/collaboration-next*/**/*.mjs",
];
const layout = [
  /^src\/components\/collaboration\/next\/(?:(?:checks|sharing|devices)\/)?[a-z][a-z0-9]*(?:-[a-z0-9]+)*\.tsx?$/,
  /^src\/app\/my\/(?:workbench(?:\/connection-callback)?|delegations)\/page\.tsx$/,
  /^src\/app\/my\/workbench\/notify-worker\.js\/route\.ts$/,
  /^src\/messages\/collaboration-(?:next|checks|sharing|devices|delegations)(?:-[a-z0-9]+)*\.ts$/,
  /^scripts\/collaboration-next(?:-[a-z0-9]+)+(?:\.test)?\.mjs$/,
];
const requests = new Set([
  "network.ts", "devices/login-client.ts", "devices/login-server.ts", "devices/sign-out.ts",
  "devices/push.ts", "devices/delegation-api.ts",
]);
const rule = {
  meta: { type: "problem", schema: [] },
  create(context) {
    const path = relative(context.cwd, context.filename).replaceAll("\\", "/");
    const local = path.startsWith(root) ? path.slice(root.length) : "";
    const report = (node, message) => context.report({ node, message });
    const common = {
      Program(node) {
        if (!layout.some(pattern => pattern.test(path))) report(node, "Use a lower-case, hyphenated name in the assigned workbench directory.");
        for (const comment of context.sourceCode.getAllComments()) report(comment, "Keep code free of comments.");
      },
    };
    if (path.startsWith("scripts/")) return common;
    function check(node, key) {
      if (key === "console") report(node, "Keep workbench data out of logs.");
      if (key === "fetch" && !requests.has(local)) report(node, "Use the authenticated client for this domain.");
      if ((key === "localStorage" && local !== "session-guard.tsx")
        || (key === "sessionStorage" && local !== "storage.ts")
        || (key === "indexedDB" && local !== "devices/storage.ts")
        || key === "caches") report(node, "Keep private work in memory. Use only the dedicated receipt or device store.");
    }
    return {
      ...common,
      Identifier(node) { check(node, node.name); },
      MemberExpression(node) {
        if (node.computed && node.property.type === "Literal") check(node, node.property.value);
      },
      ImportDeclaration(node) {
        if (["@/lib/api", "@/hooks/use-api"].includes(node.source.value)) report(node, "Use the authenticated client for this domain.");
      },
      JSXAttribute(node) {
        if (node.name.name === "dangerouslySetInnerHTML") report(node, "Render private content as text.");
      },
    };
  },
};

const workbench = {
  files,
  plugins: { workbench: { rules: { boundary: rule } } },
  rules: { "workbench/boundary": "error" },
};

export default workbench;

import assert from "node:assert/strict";
import test from "node:test";
import { ESLint } from "eslint";

const eslint = new ESLint({ cache: false });
const root = "src/components/collaboration/next/";
const read = async (filePath, code = "export const valid = 1;") => {
  const [result] = await eslint.lintText(code, { filePath });
  return result.messages.filter(entry => entry.ruleId === "workbench/boundary");
};

test("V6 ESLint applies the same directory, hyphenated file name and no-comments rules to panels, pages, translations and tests", async () => {
  for (const file of [
    root + "provider.tsx", root + "sharing/coordinates.ts", root + "devices/index.tsx", root + "checks/test-case.tsx",
    "src/app/my/workbench/page.tsx", "src/app/my/workbench/notify-worker.js/route.ts",
    "src/app/my/workbench/connection-callback/page.tsx", "src/app/my/delegations/page.tsx",
    "src/messages/collaboration-next.ts", "src/messages/collaboration-delegations.ts",
    "scripts/collaboration-next-sharing.test.mjs", "scripts/collaboration-next-checks-model.mjs",
  ]) {
    assert.deepEqual(await read(file), []);
    assert.ok((await read(file, "const value = 1; // internal")).length, file);
  }
  for (const invalid of [
    "src/app/my/workbench/Other/page.tsx", root + "sharing/SomePage.ts", root + "checks/helper_file.tsx",
    root + "unexpected/index.tsx", root + "devices/deeper/nested.ts", root + "old.js",
    "scripts/collaboration-next-sharing_Details.test.mjs", "scripts/collaboration-next-sharing/extra.mjs",
  ]) assert.ok((await read(invalid)).length, invalid);
});

test("V6 ESLint prevents logging private content and keeps transport and persistence outside UI code", async () => {
  for (const file of ["desk.tsx", "checks/index.tsx", "sharing/entry.tsx", "sharing/source.ts", "devices/consent.tsx"]) {
    for (const code of [
      'fetch("/test");', 'window["fetch"]("/test");', 'console.log("test");', 'window.localStorage.clear();',
      'window.sessionStorage.setItem("k","v");', 'indexedDB.open("internal");', 'globalThis["console"].log("x");',
      'const { fetch: send } = window;', 'const { sessionStorage: stash } = window;',
      'import { useApi } from "@/hooks/use-api";', 'import { api } from "@/lib/api";',
    ]) assert.ok((await read(root + file, code)).length, file + " " + code);
    if (file.endsWith(".tsx")) assert.ok((await read(root + file, 'const el = <div dangerouslySetInnerHTML={{__html: value}}/>;')).length);
  }
  for (const [file, code] of [
    ["network.ts", "const request = fetch;"], ["devices/login-server.ts", "const request = fetch;"],
    ["devices/storage.ts", "const state = window.indexedDB;"], ["storage.ts", "const state = window.sessionStorage;"],
    ["session-guard.tsx", "const keep = window.localStorage;"],
  ]) {
    assert.deepEqual(await read(root + file, code), []);
    assert.ok((await read(root + file, 'console.log("wrong");')).length);
  }
});

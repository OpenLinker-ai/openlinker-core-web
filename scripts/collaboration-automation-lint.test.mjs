import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { ESLint } from "eslint";

const root=fileURLToPath(new URL("..",import.meta.url));
const rules=fileURLToPath(new URL("./collaboration-automation-lint.mjs",import.meta.url));
const lint=new ESLint({cwd:root,overrideConfigFile:rules,cache:false});
const components="src/components/collaboration/extensions/automation/";
const library="src/lib/collaboration/extensions/automation/";

test("automation ESLint rejects unscoped files, comments, implicit submits, raw HTML, persistent copies and direct requests",async()=>{
  const checks=[
    [components+"WrongName.tsx","export const Value = 1"],
    [library+"nested/work.ts","export type Value = string"],
    [components+"panel.tsx","/".repeat(2)+" invalid\nexport const Value = 1"],
    [components+"form.tsx","export const Form = () => <form/>"],
    [components+"save.tsx","export const Save = () => <button>OK</button>"],
    [components+"save.tsx",'export const Save = () => <button type="submit">OK</button>'],
    [components+"panel.tsx","export const Pane = () => <div dangerouslySetInnerHTML={{ __html: value }}/>"],
    [library+"store.ts",'window.sessionStorage.setItem("a","b")'],
    [library+"store.ts",'localStorage.getItem("private")'],
    [library+"transport.ts",'fetch("/api/v1/collaboration/sessions")'],
    [library+"trace.ts",'console.log("private")'],
  ];
  for(const [filePath,source] of checks) {
    const [result]=await lint.lintText(source,{filePath});
    assert.ok(result.messages.some(message=>message.ruleId==="automation/extension-boundary"),filePath);
  }
});

test("both automation entry points, their typed transports, messages and test modules satisfy the scoped ESLint config",async()=>{
  const results=await lint.lintFiles([
    components+"**/*.{ts,tsx,js,mjs,jsx}",library+"**/*.{ts,tsx,js,mjs,jsx}",
    "src/messages/collaboration-automation.ts","scripts/collaboration-automation*.mjs",
  ]);
  for(const entry of [components+"index.tsx",library+"index.ts"]) assert.ok(results.some(r=>r.filePath.endsWith(entry)));
  const errors=results.filter(row=>row.errorCount>0).map(row=>[
    row.filePath.slice(root.length),row.messages.filter(m=>m.severity===2).map(m=>[m.line,m.ruleId,m.message]),
  ]);
  assert.deepEqual(errors,[]);
});

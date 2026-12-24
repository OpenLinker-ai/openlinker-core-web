import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { dirname, join, relative, sep } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import ts from "typescript";

import {
  dependentWaveAllowlistForProduct,
  REQUIRED_PAGE_BUDGETS,
} from "./server-page-wave-budget.mjs";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const appRoot = join(root, "src/app");
const { name: packageName } = JSON.parse(await readFile(join(root, "package.json"), "utf8"));
const dependentWaveAllowlist = dependentWaveAllowlistForProduct(packageName);

async function pageFiles(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) files.push(...await pageFiles(path));
    if (entry.isFile() && entry.name === "page.tsx") files.push(path);
  }
  return files;
}

function normalizedRelativePath(path) {
  return relative(root, path).split(sep).join("/");
}

function functionName(node, sourceFile) {
  if (node.name && ts.isIdentifier(node.name)) return node.name.text;
  if (ts.isVariableDeclaration(node.parent) && ts.isIdentifier(node.parent.name)) {
    return node.parent.name.text;
  }
  return `<anonymous@${sourceFile.getLineAndCharacterOfPosition(node.getStart()).line + 1}>`;
}

function requestCallName(node) {
  if (!ts.isCallExpression(node)) return "";
  const expression = node.expression;
  const name = ts.isIdentifier(expression)
    ? expression.text
    : ts.isPropertyAccessExpression(expression)
      ? expression.name.text
      : "";
  return /^(?:apiFetch.*|fetch[A-Z].*|getPlatformFeatures)$/.test(name) ? name : "";
}

function requestWaves(node, sourceFile) {
  const events = [];

  function visit(current) {
    if (current !== node && ts.isFunctionLike(current)) return;

    const requestName = requestCallName(current);
    if (requestName) {
      const location = sourceFile.getLineAndCharacterOfPosition(current.getStart());
      events.push({ type: "request", position: current.getEnd(), requestName, line: location.line + 1 });
    }
    if (ts.isAwaitExpression(current)) {
      events.push({ type: "barrier", position: current.getEnd() });
    }
    ts.forEachChild(current, visit);
  }

  visit(node.body);
  events.sort((left, right) => left.position - right.position || (left.type === "request" ? -1 : 1));

  let waves = 0;
  let blocked = false;
  const requests = [];
  for (const event of events) {
    if (event.type === "barrier") {
      if (waves > 0) blocked = true;
      continue;
    }
    if (waves === 0) waves = 1;
    else if (blocked) waves += 1;
    blocked = false;
    requests.push({ name: event.requestName, line: event.line, wave: waves });
  }
  return { waves, requests };
}

async function analyzePages() {
  const analyses = new Map();
  for (const path of await pageFiles(appRoot)) {
    const text = await readFile(path, "utf8");
    const sourceFile = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    const relativePath = normalizedRelativePath(path);

    function visit(node) {
      if (ts.isFunctionLike(node) && node.body) {
        const key = `${relativePath}#${functionName(node, sourceFile)}`;
        const analysis = requestWaves(node, sourceFile);
        if (analysis.requests.length > 0) analyses.set(key, analysis);
      }
      ts.forEachChild(node, visit);
    }
    visit(sourceFile);
  }
  return analyses;
}

function analyzeFixture(text) {
  const sourceFile = ts.createSourceFile("fixture.ts", text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  let analysis;
  function visit(node) {
    if (!analysis && ts.isFunctionLike(node) && node.body) analysis = requestWaves(node, sourceFile);
    else ts.forEachChild(node, visit);
  }
  visit(sourceFile);
  assert.ok(analysis, "fixture must contain a function");
  return analysis;
}

test("request-wave analysis catches a post-batch serial read without depending on variable names", () => {
  const parallel = analyzeFixture(`async function load() {
    const runPromise = apiFetchAuthed("/run");
    const renamedArtifactsPromise = apiFetchAuthed("/artifacts");
    await Promise.all([runPromise, renamedArtifactsPromise]);
  }`);
  const regressed = analyzeFixture(`async function load() {
    const runPromise = apiFetchAuthed("/run");
    const renamedArtifactsPromise = apiFetchAuthed("/artifacts");
    await Promise.all([runPromise, renamedArtifactsPromise]);
    const extra = await apiFetchAuthed("/events");
    return extra;
  }`);

  assert.equal(parallel.waves, 1);
  assert.equal(regressed.waves, 2);
});

test("request-wave analysis counts the discovery read as a request of its own", () => {
  const sequential = analyzeFixture(`async function Page() {
    const features = await getPlatformFeatures();
    return features.agentPresence ? await apiFetchAuthed("/notifications") : null;
  }`);
  const alongside = analyzeFixture(`async function Page() {
    const featuresPromise = getPlatformFeatures();
    const agent = await fetchCreatorAgentByParam("slug");
    return fetchAgentOfflineWaitSeconds(featuresPromise, agent);
  }`);
  const serial = analyzeFixture(`async function Page() {
    const agent = await fetchCreatorAgentByParam("slug");
    const features = await getPlatformFeatures();
    return fetchAgentOfflineWaitSeconds(features, agent);
  }`);

  assert.equal(sequential.waves, 2);
  assert.equal(alongside.waves, 2);
  assert.equal(serial.waves, 3);
  assert.deepEqual(
    serial.requests.map((request) => `${request.name}:${request.wave}`),
    ["fetchCreatorAgentByParam:1", "getPlatformFeatures:2", "fetchAgentOfflineWaitSeconds:3"],
  );
  const nested = analyzeFixture(`async function Page() {
    return await fetchAgentOfflineWaitSeconds(await getPlatformFeatures(), agent);
  }`);
  assert.equal(nested.waves, 2);
  assert.deepEqual(
    nested.requests.map((request) => `${request.name}:${request.wave}`),
    ["getPlatformFeatures:1", "fetchAgentOfflineWaitSeconds:2"],
  );
});

test("a product-only dependency allowance never relaxes the other product", () => {
  const key = "src/app/workflow/page.tsx#WorkflowPage";
  const hosted = dependentWaveAllowlistForProduct("openlinker-web");
  const core = dependentWaveAllowlistForProduct("openlinker-core-web");
  const linkedWorkflowLookup = analyzeFixture(`async function WorkflowPage() {
    const [market, workflow] = await Promise.all([fetchWorkflowMarketAgents(), apiFetch("/workflows/id")]);
    return await fetchSavedWorkflowAgents(workflow, market.items);
  }`);

  assert.equal(linkedWorkflowLookup.waves, 2);
  assert.ok(linkedWorkflowLookup.waves <= (hosted.get(key) ?? 1));
  assert.ok(linkedWorkflowLookup.waves > (core.get(key) ?? 1));
  assert.equal(core.has(key), false, "Core Web must not inherit the Hosted Workflow allowance");
  assert.deepEqual(new Map([...hosted].filter(([path]) => path !== key)), core);
  for (const allowlist of [hosted, core]) {
    assert.equal(allowlist.get("src/app/other/page.tsx#OtherPage") ?? 1, 1);
  }

  hosted.set("src/app/other/page.tsx#OtherPage", 3);
  assert.equal(dependentWaveAllowlistForProduct("openlinker-web").has("src/app/other/page.tsx#OtherPage"), false);
});

test("request-wave product selection rejects missing and unknown package names", () => {
  for (const name of [undefined, "", "openlinker-web-preview", "__proto__", "constructor"]) {
    assert.throws(() => dependentWaveAllowlistForProduct(name), /Unknown frontend product/);
  }
});

test("server pages keep independent Core reads within an explicit request-wave budget", async () => {
  const analyses = await analyzePages();
  const failures = [];

  for (const [key, analysis] of analyses) {
    const budget = REQUIRED_PAGE_BUDGETS.get(key) ?? dependentWaveAllowlist.get(key) ?? 1;
    if (analysis.waves > budget) {
      const detail = analysis.requests
        .map((request) => `${request.name}@${request.line}:wave${request.wave}`)
        .join(", ");
      failures.push(`${key} uses ${analysis.waves} request waves (budget ${budget}): ${detail}`);
    }
  }

  assert.deepEqual(failures, []);

  for (const [key, budget] of REQUIRED_PAGE_BUDGETS) {
    assert.ok(analyses.has(key), `required page budget target is missing: ${key}`);
    assert.ok(analyses.get(key).waves <= budget, `${key} exceeded its ${budget}-wave contract`);
  }
  for (const [key, budget] of dependentWaveAllowlist) {
    assert.equal(analyses.get(key)?.waves, budget, `remove or update stale dependency allowlist: ${key}`);
  }
});

import assert from "node:assert/strict";
import test from "node:test";

import {
  capabilityPath,
  directoryPageItems,
  extensionTabs,
  legacyCapabilityTarget,
  legacySkillsTarget,
  packageVersionLabel,
} from "../src/lib/extension-directory.mjs";

test("Skill and MCP share one entry whose tabs keep the chosen source", () => {
  assert.deepEqual(extensionTabs("skill", "platform"), [
    { type: "skill", href: "/skills", current: true },
    { type: "mcp", href: "/mcps", current: false },
  ]);
  assert.deepEqual(extensionTabs("mcp", "catalog"), [
    { type: "skill", href: "/skills?tab=catalog", current: false },
    { type: "mcp", href: "/mcps?tab=catalog", current: true },
  ]);
});

test("capability directory URLs move to /capabilities with every segment encoded", () => {
  assert.equal(capabilityPath("data/sql-query"), "/capabilities/data/sql-query");
  assert.equal(capabilityPath("a b/c?d"), "/capabilities/a%20b/c%3Fd");
  assert.equal(legacyCapabilityTarget(["data", "sql-query"]), "/capabilities/data/sql-query");
  assert.equal(legacyCapabilityTarget(["a b", "c?d"]), "/capabilities/a%20b/c%3Fd");
  assert.equal(legacyCapabilityTarget([]), "/capabilities");
  assert.equal(legacyCapabilityTarget(undefined), "/capabilities");
});

test("old capability directory links redirect, package searches stay on /skills", () => {
  assert.equal(legacySkillsTarget({}), null);
  assert.equal(legacySkillsTarget({ tab: "packages", q: "pdf" }), null);
  assert.equal(legacySkillsTarget({ tab: "catalog" }), null);
  assert.equal(legacySkillsTarget({ q: "pdf" }), null);
  assert.equal(legacySkillsTarget({ sort: "newest" }), null);
  assert.equal(legacySkillsTarget({ sort: "name" }), null);
  assert.equal(legacySkillsTarget({ tab: "capabilities" }), "/capabilities");
  assert.equal(
    legacySkillsTarget({ category: "data", q: "sql", page: "2" }),
    "/capabilities?category=data&q=sql&page=2",
  );
  for (const sort of ["order", "category_asc", "name_asc", "category"])
    assert.equal(legacySkillsTarget({ sort }), `/capabilities?sort=${sort}`);
  assert.equal(
    legacySkillsTarget({ tab: "capabilities", category: "ai", extra: "x" }),
    "/capabilities?category=ai",
  );
  assert.equal(legacySkillsTarget({ category: ["a", "b"] }), "/capabilities");
  assert.equal(legacySkillsTarget({ tab: "packages", category: "data" }), null);
});

test("numbered pagination keeps the first, last and nearby pages", () => {
  assert.deepEqual(directoryPageItems(1, 1), []);
  assert.deepEqual(directoryPageItems(1, 5), [1, 2, 3, 4, 5]);
  assert.deepEqual(directoryPageItems(1, 7), [1, 2, 3, 4, 5, 6, 7]);
  assert.deepEqual(directoryPageItems(1, 10), [1, 2, 3, "gap", 10]);
  assert.deepEqual(directoryPageItems(5, 10), [1, "gap", 4, 5, 6, "gap", 10]);
  assert.deepEqual(directoryPageItems(10, 10), [1, "gap", 8, 9, 10]);
  assert.deepEqual(directoryPageItems(3, 10), [1, 2, 3, 4, "gap", 10]);
  assert.deepEqual(directoryPageItems(12, 10), [1, "gap", 8, 9, 10]);
});

test("cards show readable versions and hide snapshot identifiers", () => {
  assert.equal(packageVersionLabel("1.2.0"), "1.2.0");
  assert.equal(packageVersionLabel("v2"), "v2");
  assert.equal(packageVersionLabel("0.3.1-beta.1"), "0.3.1-beta.1");
  assert.equal(packageVersionLabel("snapshot-20261008-b9ba399dd88b"), null);
  assert.equal(packageVersionLabel("b9ba399dd88b082b926e261e8ccfb843d20aa066"), null);
  assert.equal(packageVersionLabel(""), null);
  assert.equal(packageVersionLabel(undefined), null);
});

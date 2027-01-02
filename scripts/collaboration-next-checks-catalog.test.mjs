import assert from "node:assert/strict";
import test from "node:test";
import { scenario, mount, owned, click, field, type, button } from "./collaboration-next-checks-harness.mjs";
import { setup, openOffer, openItem, connections, connection, targets, rule } from "./collaboration-next-checks-fixtures.mjs";

test("G07 verified applicant sees Core's cost-free summary with numeric GitHub application and public constraints only", async () => {
  const { next } = scenario();
  setup(next);
  next.set("/offers/F4/requirements", { F: "F3", required: true, requirements: {
    target_count: 3, checks: [{ app: 77, name: "build" }], reviews: 2, environment: "isolated", suites: ["unit-suite"], attempt_limit: 3,
    proof_seconds: 86400, payer: "SECRET", connection_ref: "SECRET",
  } });
  await mount(openOffer, async host => {
    for (const text of ["77", "build", "isolated", "unit-suite", "24", "3"]) assert.ok(host.textContent.includes(text), text);
    assert.doesNotMatch(host.innerHTML, /SECRET/);
  });
});

test("G01 G16 selectors resolve the complete authorized cursor chain and intersect actual self-execution targets", async () => {
  const { next, original, reads } = scenario();
  setup(next);
  original.set("/items/I", owned);
  next.set("/connections?purpose=configure", { ...connections, items: [], next_cursor: "after/1" });
  next.set("/connections?purpose=configure&cursor=after%2F1", { ...connections, next_cursor: null });
  next.set("/rules", { items: [{ ...rule, checks: [{ app: 77, name: "build" }] }], next_cursor: null });
  next.set("/connections?purpose=execute", { ...connections, items: [{ ...connection, targets: [targets[0]] }] });
  await mount(openItem, async host => {
    await click(field(host, /交付必须附回归证明/));
    await click(host.querySelectorAll("input[name=policy]")[3]);
    await type(field(host, /本人连接/), "C1");
    assert.ok(reads.includes("/connections?purpose=configure&cursor=after%2F1"));
    assert.ok(reads.includes("/connections?purpose=execute"));
    assert.match(host.textContent, /Review-1/);
    assert.doesNotMatch(host.textContent, /Review-2/);
    assert.ok(field(host, /检查规则/).textContent.includes(rule.label));
    assert.equal(button(host, "预览交付约定").disabled, true);
  });
});

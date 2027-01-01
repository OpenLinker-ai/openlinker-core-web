import assert from "node:assert/strict";
import test from "node:test";

import { runErrorMessage, sessionIsolationDisplay } from "../src/lib/i18n-labels.ts";

test("order isolation is described as a report from the seller", () => {
  assert.deepEqual(sessionIsolationDisplay("reported", "zh"), { reported: true, label: "订单隔离", value: "已开启（卖家上报）" });
  assert.deepEqual(sessionIsolationDisplay("reported", "en"), { reported: true, label: "Order isolation", value: "On (seller-reported)" });
  for (const status of ["not_reported", "not_applicable"]) {
    assert.deepEqual(sessionIsolationDisplay(status, "zh"), { reported: false, label: "订单隔离", value: "未上报" });
    assert.deepEqual(sessionIsolationDisplay(status, "en"), { reported: false, label: "Order isolation", value: "Not reported" });
  }
});

test("nothing is shown while the platform cannot tell", () => {
  for (const status of ["unknown", "", undefined, null, "verified_by_platform", "toString", "__proto__", ["reported"]]) {
    for (const locale of ["zh", "en"]) assert.equal(sessionIsolationDisplay(status, locale), null, JSON.stringify(status));
  }
});

test("every failure an Agent Node reports has its own explanation", () => {
  const codes = [
    "PROVIDER_AUTH_FAILED",
    "PROVIDER_USAGE_LIMITED",
    "PROVIDER_UNREACHABLE",
    "PROVIDER_UNRESPONSIVE",
    "PROVIDER_PROTOCOL_ERROR",
    "PROVIDER_INCOMPLETE",
    "RESOURCE_LIMIT_EXCEEDED",
    "RESOURCE_USAGE_UNAVAILABLE",
    "SESSION_ISOLATION_UNVERIFIED",
    "MCP_TOOLS_UNAVAILABLE",
    "DELEGATION_UNFINISHED",
  ];
  for (const locale of ["zh", "en"]) {
    const messages = codes.map((code) => runErrorMessage(code, "raw text from the Agent", locale));
    assert.equal(new Set(messages).size, codes.length);
    for (const [index, message] of messages.entries()) {
      assert.ok(!message.includes(codes[index]) && !message.includes("raw text"), message);
      assert.equal(/[\p{Script=Han}]/u.test(message), locale === "zh", message);
    }
  }
});

test("failures that only the owner can settle name the owner", () => {
  for (const code of ["PROVIDER_AUTH_FAILED", "PROVIDER_PROTOCOL_ERROR", "SESSION_ISOLATION_UNVERIFIED", "MCP_TOOLS_UNAVAILABLE"]) {
    assert.match(runErrorMessage(code, undefined, "zh"), /所有者/, code);
    assert.match(runErrorMessage(code, undefined, "en"), /owner/, code);
  }
});

import assert from "node:assert/strict";
import test from "node:test";

import { a2aConformanceMessageParts, apiSnippetSampleInput } from "../src/lib/a2a-conformance-input.mjs";

test("uses a text part when the Agent has no structured input contract", () => {
  assert.deepEqual(a2aConformanceMessageParts("hello", {}), [{ kind: "text", text: "hello" }]);
});

test("uses an explicit JSON object as the exact A2A data input", () => {
  assert.deepEqual(
    a2aConformanceMessageParts('{"topic":"explicit","count":2}', {
      capability: { input_schema: { type: "object" } },
    }),
    [{ kind: "data", data: { topic: "explicit", count: 2 } }],
  );
});

test("adapts a published example to the operator sample without breaking other fields", () => {
  const agent = {
    capability: {
      input_schema: {
        type: "object",
        required: ["topic", "source_url", "format"],
        properties: {
          topic: { type: "string" },
          source_url: { type: "string", format: "uri" },
          format: { type: "string", enum: ["brief", "detailed"] },
        },
      },
    },
    examples: [{
      input_json: {
        topic: "published topic",
        source_url: "https://example.com/published",
        format: "brief",
      },
    }],
  };
  assert.deepEqual(a2aConformanceMessageParts("operator topic", agent), [{
    kind: "data",
    data: {
      topic: "operator topic",
      source_url: "https://example.com/published",
      format: "brief",
    },
  }]);
});

test("synthesizes every required primitive field when no example is published", () => {
  const agent = {
    capability: {
      input_schema: {
        type: "object",
        required: ["topic", "source_url", "budget", "format", "include_appendix"],
        properties: {
          topic: { type: "string" },
          source_url: { type: "string", format: "uri" },
          budget: { type: "number", minimum: 5 },
          format: { type: "string", enum: ["brief", "detailed"] },
          include_appendix: { type: "boolean" },
        },
      },
    },
  };
  assert.deepEqual(a2aConformanceMessageParts("schema-aware topic", agent), [{
    kind: "data",
    data: {
      topic: "schema-aware topic",
      source_url: "https://example.com/openlinker-a2a-conformance",
      budget: 5,
      format: "brief",
      include_appendix: false,
    },
  }]);
});

test("API sample input prefers the first published example", () => {
  assert.deepEqual(
    apiSnippetSampleInput({
      capability: { input_schema: { type: "object", required: ["topic"], properties: { topic: { type: "string" } } } },
      examples: [{ input_json: {} }, { input_json: { topic: "solar panels" } }],
    }),
    { topic: "solar panels" },
  );
});

test("API sample input follows the published schema with typed values", () => {
  const agent = {
    capability: {
      input_schema: {
        type: "object",
        additionalProperties: false,
        required: ["text", "count", "tone", "website", "strict"],
        properties: {
          text: { type: "string" },
          count: { type: "integer", minimum: 3 },
          tone: { type: "string", enum: ["formal", "casual"] },
          website: { type: "string", format: "uri" },
          strict: { type: "boolean" },
          notes: { type: "string" },
        },
      },
    },
    examples: [],
  };
  assert.deepEqual(apiSnippetSampleInput(agent), {
    text: "your_value",
    count: 3,
    tone: "formal",
    website: "https://example.com",
    strict: false,
  });
});

test("API sample input fills one free-text field when nothing is required", () => {
  assert.deepEqual(
    apiSnippetSampleInput({
      capability: { input_schema: { type: "object", properties: { mode: { enum: ["a"] }, query: { type: "string" } } } },
    }),
    { query: "your_value" },
  );
});

test("API sample input is left to the caller when there is no object schema", () => {
  assert.equal(apiSnippetSampleInput({}), undefined);
  assert.equal(apiSnippetSampleInput({ capability: { input_schema: { type: "string" } } }), undefined);
});

test("API sample input gives up on schemas that would need too many values", () => {
  const huge = { type: "object", required: ["items"], properties: { items: { type: "array", minItems: 1_000_000_000, items: { type: "string" } } } };
  assert.equal(apiSnippetSampleInput({ capability: { input_schema: huge } }), undefined);
  const nested = {
    type: "object",
    required: ["rows"],
    properties: { rows: { type: "array", minItems: 1000, items: { type: "array", minItems: 1000, items: { type: "integer" } } } },
  };
  assert.equal(apiSnippetSampleInput({ capability: { input_schema: nested } }), undefined);
});

test("API sample input keeps short required arrays", () => {
  const schema = { type: "object", required: ["tags"], properties: { tags: { type: "array", minItems: 2, items: { type: "string" } } } };
  assert.deepEqual(apiSnippetSampleInput({ capability: { input_schema: schema } }), { tags: ["your_value", "your_value"] });
});

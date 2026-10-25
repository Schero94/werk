import assert from "node:assert/strict";
import { test } from "node:test";
import type { ToolSet } from "ai";
import { composeModelHarness, type ModelHarnessLayer, modelHarnessFor } from "../../src/index.ts";

const call = { sessionId: "s", cacheKey: "k", step: 0 };

test("modelHarnessFor picks the layers that match, broadest first", () => {
  assert.deepEqual(modelHarnessFor({ adapter: "anthropic", providerId: "anthropic", modelId: "claude-x" }).layers, [
    "base",
    "anthropic",
  ]);
  assert.deepEqual(modelHarnessFor({ adapter: "openai", providerId: "openai", modelId: "gpt" }).layers, [
    "base",
    "openai",
  ]);
});

test("the base layer adds the cache key without overriding one already set", () => {
  const p = modelHarnessFor({ adapter: "openai", providerId: "openai", modelId: "gpt" });
  assert.deepEqual(p.request({}, call), { openai: { promptCacheKey: "k" } });
  assert.deepEqual(p.request({ openai: { promptCacheKey: "x", reasoningEffort: "low" } }, call), {
    openai: { promptCacheKey: "x", reasoningEffort: "low" },
  });
});

test("layers run in order and can rename tools", () => {
  const rename: ModelHarnessLayer = {
    name: "rename",
    match: { model: /^glm-/ },
    tools: ({ tools, names }) => {
      const { read_file, ...rest } = tools;
      return { tools: { ...rest, ...(read_file ? { Read: read_file } : {}) }, names: { ...names, Read: "read_file" } };
    },
    system: (s) => `${s}!`,
  };
  const shout: ModelHarnessLayer = { name: "shout", match: {}, system: (s) => s.toUpperCase() };
  const p = composeModelHarness([shout, rename]);
  assert.equal(p.system("hi", call), "HI!");
  const out = p.tools({ read_file: {}, search: {} } as unknown as ToolSet, call);
  assert.deepEqual(Object.keys(out.tools).sort(), ["Read", "search"]);
  assert.deepEqual(out.names, { Read: "read_file" });
  assert.equal(modelHarnessFor({ adapter: "openai", providerId: "x", modelId: "glm-5" }, [rename]).layers[0], "rename");
});

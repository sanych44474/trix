// scripts/lib/miniYaml.mjs reads packages/contracts/openapi.yaml for the contract tests (the repo
// has no YAML dependency). These pin the constructs that file uses.
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseYaml } from "../scripts/lib/miniYaml.mjs";

test("miniYaml: block maps, sequences at the key's indent, flow collections and scalars", () => {
  const doc = [
    "# comment",
    "a: 1",
    "b: {x: true, y: [1, 2], z: 'it''s'}",
    "list:",
    "- {url: /}",
    "- plain",
    "- key: v",
    "  other: 2",
    "empty: []",
    "'200':",
    "  description: >-",
    "    folded text",
    "    continues",
    "  enum: [a,",
    "    b]",
    "path/{id}: null",
    "q: \"he said \\\"hi\\\"\"",
  ].join("\n");
  assert.deepEqual(parseYaml(doc), {
    a: 1,
    b: { x: true, y: [1, 2], z: "it's" },
    list: [{ url: "/" }, "plain", { key: "v", other: 2 }],
    empty: [],
    "200": { description: "folded text continues", enum: ["a", "b"] },
    "path/{id}": null,
    q: 'he said "hi"',
  });
});

test("miniYaml: reads the real spec down to a request schema", () => {
  type Spec = { paths: Record<string, { post: { requestBody: { content: Record<string, { schema: { $ref: string } }> } } }>; components: { schemas: { X: { required: string[] } } } };
  const spec = parseYaml(`openapi: 3.1.0\npaths:\n  /x:\n    post:\n      requestBody:\n        content:\n          application/json:\n            schema: {$ref: '#/components/schemas/X'}\ncomponents:\n  schemas:\n    X:\n      type: object\n      required: [a]\n`);
  assert.equal((spec as Spec).paths["/x"].post.requestBody.content["application/json"].schema.$ref, "#/components/schemas/X");
  assert.deepEqual((spec as Spec).components.schemas.X.required, ["a"]);
});

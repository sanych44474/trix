import { test } from "node:test";
import assert from "node:assert/strict";
import { missingFromCatalog } from "../scripts/lib/catalog.mjs";

test("catalog check: a nested vision list is compared id by id, not as one joined string", () => {
  const listed = ["a:free", "vl:free", "g:free"];
  assert.deepEqual(missingFromCatalog(["a:free", ["vl:free", "g:free"], "a:free"], listed), []);
  assert.deepEqual(missingFromCatalog(["a:free", ["gone:free"], undefined], listed), ["gone:free"]);
});

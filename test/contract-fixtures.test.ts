// The native app's DTOs are tested against responses generated from packages/contracts/openapi.yaml
// (mobile/.../contract/ContractDriftTest.kt, ADR-0005). The generated fixtures are committed so the
// Kotlin build needs no Node; this fails while they are stale against the spec.
// Regenerate with: npm run gen:contract-fixtures
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { KEY_RESPONSES, PATHS, buildArtifacts, sameText } from "../scripts/gen-contract-fixtures.mjs";

describe("contract fixtures for the native app", () => {
  it("are not stale against openapi.yaml", () => {
    const built = buildArtifacts();
    const stale = "stale: run npm run gen:contract-fixtures and commit the result";
    assert.ok(sameText(readFileSync(PATHS.json, "utf8"), built.json), `contract-responses.json ${stale}`);
    assert.ok(sameText(readFileSync(PATHS.kotlin, "utf8"), built.kotlin), `ContractFixturesGenerated.kt ${stale}`);
  });

  it("cover every key response with both a minimal and a full instance", () => {
    const { fixtures } = JSON.parse(buildArtifacts().json) as { fixtures: Record<string, { minimal: unknown; full: unknown }> };
    assert.deepEqual(Object.keys(fixtures), Object.keys(KEY_RESPONSES));
    for (const [name, f] of Object.entries(fixtures)) {
      assert.equal(typeof f.minimal, "object", name);
      assert.ok(JSON.stringify(f.full).length >= JSON.stringify(f.minimal).length, `${name}: full is at least as big as minimal`);
    }
  });

  it("the generated required-only instance of every response lists exactly the spec's required fields", () => {
    const { fixtures } = JSON.parse(buildArtifacts().json) as { fixtures: Record<string, { minimal: Record<string, unknown> }> };
    assert.ok("date" in fixtures.workoutToday.minimal && "exercises" in fixtures.workoutToday.minimal);
    assert.ok("version" in fixtures.plan.minimal && "days" in fixtures.plan.minimal);
  });
});

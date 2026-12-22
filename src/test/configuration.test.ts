import assert from "node:assert/strict";
import type { Uri } from "vscode";
import { installVscodeMock, MockUri } from "./vscodeMock";

test("OMP settings read only the omp namespace and preserve resource scope and explicit values", () => {
  const vscode = installVscodeMock();
  const resource = MockUri.file("/tmp/project/file.ts") as unknown as Uri;
  const calls: Array<{ section: string; resource: unknown }> = [];
  const values = new Map<string, unknown>();
  vscode.workspace.getConfiguration = (section: string, requestedResource: unknown) => {
    calls.push({ section, resource: requestedResource });
    const namespace = section === "omp" || section === "omp.inlineCompletions";
    return {
      get: (key: string, fallback: unknown) => {
        if (!namespace) throw new Error(`Unexpected settings namespace: ${section}`);
        const qualifiedKey = section === "omp.inlineCompletions" ? `inlineCompletions.${key}` : key;
        return values.get(qualifiedKey) ?? fallback;
      },
    };
  };

  try {
    const { piConfiguration } =
      require("../vscode/settings/configuration") as typeof import("../vscode/settings/configuration");
    assert.equal(piConfiguration().get("model", ""), "");
    assert.equal(piConfiguration("inlineCompletions", resource).get("enabled", false), false);

    values.set("model", "fixture-model");
    values.set("inlineCompletions.enabled", true);
    assert.equal(piConfiguration().get("model", ""), "fixture-model");
    assert.equal(piConfiguration("inlineCompletions", resource).get("enabled", false), true);

    values.set("model", "");
    values.set("inlineCompletions.enabled", false);
    assert.equal(piConfiguration().get("model", "fallback"), "");
    assert.equal(piConfiguration("inlineCompletions", resource).get("enabled", true), false);
    assert.deepEqual(calls, [
      { section: "omp", resource: undefined },
      { section: "omp.inlineCompletions", resource },
      { section: "omp", resource: undefined },
      { section: "omp.inlineCompletions", resource },
      { section: "omp", resource: undefined },
      { section: "omp.inlineCompletions", resource },
    ]);
  } finally {
    vscode.restore();
  }
});
